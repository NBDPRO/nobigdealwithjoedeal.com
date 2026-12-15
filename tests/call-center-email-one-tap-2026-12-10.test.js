#!/usr/bin/env node
/**
 * tests/call-center-email-one-tap-2026-12-10.test.js — the one-tap Done / snooze
 * under each row of the "Calls: N new or due today" email (2026-12-10), the page
 * half. Server half (which rows are emailed, the links' shape):
 * tests/calls-email-new-or-due-2026-12-10.test.js.
 *
 * The email link is dashboard.html?open=promises&item=<callId>&do=done|snooze1|
 * snooze3|snooze7#calls. The link alone changes nothing (a mail scanner fetching
 * it has no session); the CRM page runs the deck's own Done / snooze for THAT call
 * as the signed-in user, through the existing callCenterAction callable, and shows
 * the usual Undo toast. docs/pro/js/call-center-view.js is vm-loaded with a fake
 * callable, so the real deepLink() runs.
 *
 *   - Done on a call with a follow-up task ticks the task; without one it marks
 *     the call handled; each snooze sends its days; one call per tap
 *   - an Undo toast follows, and Undo sends the reverse action
 *   - the promise list is read again afterwards (the banner and Home catch up)
 *   - a plain ?open=promises&item= link (no do=) still just opens the deck
 *   - an unknown do=, or an item that is not a call id, never acts: the deck opens
 *   - an item that is already cleared says so, acts on nothing, opens nothing
 *   - a viewer's tap never acts; a failed action says so and offers no fake Undo
 *   - every action the email can carry is one the page handles
 *
 * Run: node tests/call-center-email-one-tap-2026-12-10.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const L = require(path.join(ROOT, 'functions/call-center-logic.js'));

let passed = 0, failed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail ? '\n      ' + detail : '')); }
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// The page's deep link polls every 250 ms (60 tries). The page under test gets a timer that
// fires after at most 10 ms, so each boot settles in a fraction of a second; the try count is
// the page's own and is unchanged.
const fastTimer = (fn, ms) => setTimeout(fn, Math.min(Number(ms) || 0, 10));

const ITEMS = () => ([
  { callId: 'cube_A1task', who: 'Dana Rivers', leadId: 'LD', phoneDigits: '5135550101', kind: 'due', due: '2026-12-10', promises: ['Send the quote'], hasTask: true, channel: 'call', startedAtMs: Date.now() - 3600e3 },
  { callId: 'cube_B2plain', who: 'Pat Example', leadId: null, phoneDigits: '5135550102', kind: 'nofile', promises: ['Call back Friday'], hasTask: false, channel: 'call', startedAtMs: Date.now() - 7200e3 },
  { callId: 'cube_C3more', who: 'Kim Roofer', leadId: 'LK', phoneDigits: '5135550103', kind: 'urgent', promises: [], hasTask: false, channel: 'call', startedAtMs: Date.now() - 1800e3 },
]);

// One boot of the page at a given URL. Everything the deep link touches is recorded.
function boot(search, opts) {
  opts = opts || {};
  const calls = [], toasts = [], decks = [], replaced = [];
  const view = { innerHTML: '' };
  const document = {
    readyState: 'complete',
    addEventListener() {},
    querySelector: (sel) => (sel === '#view-calls .view-scroll' ? view : null),
    querySelectorAll: () => [],
    getElementById: () => null,
    activeElement: null,
  };
  const win = {
    document, _userClaims: opts.claims || {}, _user: { uid: 'U' }, _leads: [],
    NBDTriageDeck: opts.noDeck ? undefined : { open: (o) => { decks.push(o); } },
    db: {}, collection: (db, n) => n, where: () => null, orderBy: () => null, limit: () => null, query: (c) => c,
    getDocs: async () => ({ docs: [] }),
    location: { search, pathname: '/pro/dashboard.html', hash: '#calls' },
    showToast: (a, b) => { toasts.push(typeof a === 'object' ? a : { message: a, type: b }); },
    _functions: {},
  };
  // The page calls window._httpsCallable(functions, name)(data).
  win._httpsCallable = (_f, name) => async (data) => {
    calls.push({ name, data });
    if (name === 'callCenterAction' && opts.failAction) throw new Error('boom');
    if (name === 'callPromisesList') return { data: { items: opts.items === undefined ? ITEMS() : opts.items, counts: {} } };
    return { data: { ok: true, items: [] } };
  };
  const sandbox = {
    window: win, document, console, setTimeout: fastTimer, Promise, URLSearchParams, Date, Object, Array, String, Number, JSON, Math, RegExp,
    CSS: { escape: (s) => String(s) }, history: { replaceState: (a, b, u) => replaced.push(u) },
  };
  win.history = sandbox.history;
  vm.createContext(sandbox);
  vm.runInContext(read('docs/pro/js/call-center-view.js'), sandbox);
  return { win, CC: win.NBDCallCenter, calls, toasts, decks, replaced, actions: () => calls.filter((c) => c.name === 'callCenterAction').map((c) => c.data) };
}
async function open(search, opts) {
  const b = boot(search, opts);
  b.CC.init();
  await wait(250);   // the deep link polls (10 ms here) until the promise list has loaded
  return b;
}
const q = (item, act) => '?open=promises&item=' + encodeURIComponent(item) + (act ? '&do=' + act : '');

(async () => {
  console.log('\n1. Done — the deck\'s own Done, for that one call');
  let b = await open(q('cube_A1task', 'done'));
  ok('a call with a follow-up task: one taskDone for that call, nothing else', JSON.stringify(b.actions()) === JSON.stringify([{ id: 'cube_A1task', action: 'taskDone' }]), JSON.stringify(b.actions()));
  ok('the deck did NOT open (the tap was the action)', b.decks.length === 0);
  ok('the toast says what was done and carries an Undo', b.toasts.length === 1 && /^Done: Dana Rivers/.test(b.toasts[0].message) && typeof b.toasts[0].undoAction === 'function' && b.toasts[0].type === 'success', JSON.stringify(b.toasts.map((t) => t.message)));
  ok('the params are dropped from the URL (a refresh does not run it again)', b.replaced.length === 1 && b.replaced[0] === '/pro/dashboard.html#calls', JSON.stringify(b.replaced));
  ok('the promise list is read again after it (the banner, Home and the deck catch up)', b.calls.filter((c) => c.name === 'callPromisesList').length === 2);
  await b.toasts[0].undoAction();
  ok('Undo sends the reverse for that same call: taskUndone', b.actions().length === 2 && JSON.stringify(b.actions()[1]) === JSON.stringify({ id: 'cube_A1task', action: 'taskUndone' }), JSON.stringify(b.actions()));
  await wait(50);
  ok('…and reads the list again', b.calls.filter((c) => c.name === 'callPromisesList').length === 3);

  b = await open(q('cube_B2plain', 'done'));
  ok('a call with no follow-up task: handled (the deck\'s "✓ Handled")', JSON.stringify(b.actions()) === JSON.stringify([{ id: 'cube_B2plain', action: 'handled' }]), JSON.stringify(b.actions()));
  await b.toasts[0].undoAction();
  ok('…and its Undo is unhandled', JSON.stringify(b.actions()[1]) === JSON.stringify({ id: 'cube_B2plain', action: 'unhandled' }));

  console.log('\n2. Snooze — 1 / 3 / 7 days, the deck\'s own snooze');
  const verbs = { snooze1: [1, /^Snoozed until tomorrow: Kim Roofer/], snooze3: [3, /^Snoozed 3 days: Kim Roofer/], snooze7: [7, /^Snoozed a week: Kim Roofer/] };
  for (const act of Object.keys(verbs)) {
    b = await open(q('cube_C3more', act));
    ok(act + ': one snooze for that call with days=' + verbs[act][0], JSON.stringify(b.actions()) === JSON.stringify([{ id: 'cube_C3more', action: 'snooze', days: verbs[act][0] }]), JSON.stringify(b.actions()));
    ok(act + ': the toast says so, with an Undo', b.toasts.length === 1 && verbs[act][1].test(b.toasts[0].message) && typeof b.toasts[0].undoAction === 'function', JSON.stringify(b.toasts.map((t) => t.message)));
  }
  await b.toasts[0].undoAction();
  ok('a snooze\'s Undo is unsnooze for that call', JSON.stringify(b.actions()[1]) === JSON.stringify({ id: 'cube_C3more', action: 'unsnooze' }), JSON.stringify(b.actions()));

  console.log('\n3. Anything else just opens the deck, as before');
  b = await open(q('cube_B2plain'));
  ok('no do=: the deck opens on that item, nothing is changed', b.decks.length === 1 && b.decks[0].items[0].id === 'cube_B2plain' && b.actions().length === 0 && b.toasts.length === 0, JSON.stringify({ d: b.decks.length, first: b.decks[0] && b.decks[0].items[0].id, a: b.actions() }));
  ok('the deck is still titled and offers its own Done', b.decks[0] && b.decks[0].title === 'Said you\'d do' && /Handled|Done/.test(b.decks[0].right(b.decks[0].items[0]).label));
  for (const bad of ['delete', 'DONE', 'snooze30', 'done;x', 'snooze0', '', 'constructor', 'toString', 'hasOwnProperty', '__proto__']) {
    b = await open(q('cube_B2plain', bad));
    ok('do=' + JSON.stringify(bad) + ' is not an action: deck opens, nothing changes', b.decks.length === 1 && b.actions().length === 0 && b.toasts.length === 0, JSON.stringify({ d: b.decks.length, a: b.actions() }));
  }
  b = await open('?open=promises&do=done');
  ok('do=done with no item opens the deck (nothing to act on)', b.decks.length === 1 && b.actions().length === 0);
  b = await open(q('promise:LD123', 'done'));
  ok('a promise-TASK row (promise:<lead>) has no call to act on: the deck opens, no action', b.decks.length === 1 && b.actions().length === 0 && b.toasts.length === 0, JSON.stringify(b.actions()));
  b = await open(q('x'.repeat(200), 'done'));
  ok('an item that is not a call id (too long) never acts', b.decks.length === 1 && b.actions().length === 0);

  console.log('\n4. Already cleared, viewers, failures');
  b = await open(q('cube_GONE9', 'done'));
  ok('an item that is already cleared: says so, acts on nothing, opens nothing', b.actions().length === 0 && b.decks.length === 0 && b.toasts.length === 1 && /already cleared/.test(b.toasts[0].message) && !b.toasts[0].undoAction, JSON.stringify(b.toasts));
  b = await open(q('cube_A1task', 'done'), { items: [] });
  ok('an empty list: the same plain message, no action', b.actions().length === 0 && b.toasts.length === 1 && /already cleared/.test(b.toasts[0].message));

  b = await open(q('cube_A1task', 'done'), { claims: { role: 'viewer' } });
  ok('a viewer: nothing runs (no list read, no action, no deck)', b.actions().length === 0 && b.decks.length === 0 && b.calls.length === 0 && b.toasts.length === 0, JSON.stringify(b.calls.map((c) => c.name)));

  b = await open(q('cube_A1task', 'done'), { failAction: true });
  ok('a failed action says so plainly and offers NO Undo (nothing was done)', b.toasts.length === 1 && /Could not do that from the email/.test(b.toasts[0].message) && !b.toasts[0].undoAction && b.toasts[0].type === 'info', JSON.stringify(b.toasts));
  ok('…and the deck stays shut', b.decks.length === 0);

  console.log('\n5. The email and the page agree');
  const sweep = L.buildSweepEmail({
    items: [
      { callId: 'cube_A1task', kind: 'due', due: '2026-12-10', who: 'Dana Rivers', promises: ['Send the quote'], summary: 's', startedAtMs: Date.now() },
      { callId: 'cube_B2plain', kind: 'nofile', who: 'Pat Example', promises: [], summary: 's2', startedAtMs: Date.now() },
      { callId: 'promise:LD123', kind: 'promise', due: '2026-12-10', who: 'Lee Roof', promises: ['Mail the contract'], summary: '', startedAtMs: Date.now(), leadId: 'LD123' },
    ],
    todayYmd: '2026-12-10', slot: 'pm', fresh: { openTotal: 12 },
  });
  const hrefs = (sweep.html.match(/href="([^"]+)"/g) || []).map((h) => h.slice(6, -1).replace(/&amp;/g, '&'));
  const acts = hrefs.filter((h) => /[?&]do=/.test(h));
  const doValues = Array.from(new Set(acts.map((h) => new URL(h).searchParams.get('do')))).sort();
  ok('the email carries exactly the four actions the page handles', JSON.stringify(doValues) === JSON.stringify(['done', 'snooze1', 'snooze3', 'snooze7']), JSON.stringify(doValues));
  const bad = acts.filter((h) => {
    const u = new URL(h);
    return u.pathname !== '/pro/dashboard.html' || u.searchParams.get('open') !== 'promises' || !/^[A-Za-z0-9_-]{5,140}$/.test(u.searchParams.get('item') || '') || u.hash !== '#calls';
  });
  ok('every action link is the CRM page, open=promises, a call id the page accepts, on #calls', acts.length === 8 && bad.length === 0, JSON.stringify({ n: acts.length, bad }));
  ok('the promise-TASK row has no action links (it has no call to act on)', !acts.some((h) => /promise%3ALD123|promise:LD123/.test(h)));
  ok('the plain-text email carries a Done link and a 3-day snooze per call row', /Done: https:\/\/nobigdealwithjoedeal\.com\/pro\/dashboard\.html\?open=promises&item=cube_A1task&do=done#calls/.test(sweep.text) && /Snooze 3 days: [^\n]*item=cube_B2plain&do=snooze3#calls/.test(sweep.text) && !/Done: [^\n]*promise%3ALD123/.test(sweep.text));
  ok('the links are plain https links to the CRM: no token, no secret, no signature in them', hrefs.every((h) => !/token|sig=|secret|key=/i.test(h)));

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('FAILED: ' + fails.join(' | ')); process.exit(1); }
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

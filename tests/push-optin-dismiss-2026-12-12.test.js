/**
 * tests/push-optin-dismiss-2026-12-12.test.js — the "Turn on appointment
 * reminders" card stops coming back (Joe's live test, 2026-12-12).
 *
 * He saw it after every stage change. Causes, in push-registration.js:
 *   1. Only "Not now" snoozed it. "Enable" removed the card and saved
 *      nothing, so when the browser prompt was closed (or blocked) permission
 *      stayed 'default' and the card was offered again on the next load.
 *   2. No permanent way out, and no keyboard one.
 *   3. showWhenCalm showed it at the first calm moment, which after a stage
 *      move was the instant its toasts cleared. A toast now holds it 10 s.
 *
 * Runs the shipped card code (sliced out of the file) over the tests/lib fake
 * DOM. Run: node tests/push-optin-dismiss-2026-12-12.test.js
 */
'use strict';
const vm = require('vm');
const K = require('./lib/src-kit');
const T = K.suite('PUSH OPT-IN — Enable snoozes, "Don\'t ask again" is permanent, Escape closes');
const { ok, section } = T;

const SRC = K.read('docs/pro/js/push-registration.js');
const vars = (() => { const a = SRC.indexOf('  var SNOOZE_KEY'); return a >= 0 ? SRC.slice(a, SRC.indexOf('  var _onMessageWired', a)) : ''; })();
const code = [vars, K.sliceFn(SRC, 'snoozed'), K.sliceFn(SRC, 'snooze'), K.sliceFn(SRC, 'showOptInCard'),
  K.sliceFn(SRC, 'isTextField'), K.sliceFn(SRC, 'wireKeyboardYield'),
  'this.show = showOptInCard; this.snoozed = snoozed;'].join('\n');

function load() {
  const dom = K.makeDom();
  const store = {};
  let modalUp = false;
  dom.document.querySelector = (sel) => (modalUp && /aria-modal/.test(sel) ? {} : null);
  const calls = { mint: 0 };
  const ctx = {
    document: dom.document, Date, JSON, parseInt, String, Math, Promise,
    Notification: { permission: 'default' },
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } },
    getComputedStyle: () => ({ display: 'block' }), innerHeight: 800,
    registerAndMint: () => { calls.mint++; return Promise.resolve({ ok: false, reason: 'default' }); },
    setTimeout: () => 0,
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(code, ctx);
  const card = () => dom.document.getElementById('nbd-push-optin');
  const btn = (re) => card() && card().querySelectorAll('button').filter((b) => re.test(b.textContent))[0];
  return { dom, ctx, store, calls, card, btn, setModal: (v) => { modalUp = v; } };
}

section('the card');
ok('the card code was found (positive control)', vars.length > 20 && code.length > 2000);
{
  const h = load();
  h.ctx.show();
  ok('it shows while permission is undecided and nothing is snoozed', !!h.card() && !h.ctx.snoozed());
  ok('…with Don’t ask again, Not now and Enable', !!h.btn(/ask again/) && !!h.btn(/^Not now$/) && !!h.btn(/^Enable$/));
  K.click(h.dom, h.btn(/^Enable$/));
  ok('Enable asks the browser (registerAndMint) and closes the card', h.calls.mint === 1 && !h.card());
  ok('…and snoozes it, so a closed or blocked browser prompt does not bring it back next load', h.ctx.snoozed());
}
{
  const h = load();
  h.ctx.show();
  K.click(h.dom, h.btn(/ask again/));
  ok('Don’t ask again closes it for good', !h.card() && h.store.nbd_push_optin_never === '1' && h.ctx.snoozed());
  delete h.store.nbd_push_optin_snoozed_until;
  ok('…even after the 7-day snooze would have run out', h.ctx.snoozed());
}
{
  const h = load();
  h.ctx.show();
  h.setModal(true);
  K.fire(h.dom, h.dom.document.body, 'keydown', { key: 'Escape' });
  ok('an Escape meant for an open dialog leaves the card alone', !!h.card() && !h.ctx.snoozed());
  h.setModal(false);
  K.fire(h.dom, h.dom.document.body, 'keydown', { key: 'Escape' });
  ok('Escape closes it as Not now (7-day snooze)', !h.card() && h.ctx.snoozed() && !h.store.nbd_push_optin_never);
  ok('…and its key listener is gone', !(h.dom.document.capture.keydown || []).length);
}

section('after a stage move');
{
  const body = K.sliceFn(SRC, 'showWhenCalm');
  const t0 = 1000000;
  const run = (since, idle, toast) => {
    const st = { shown: 0, timers: 0 };
    const doc = { hidden: false, querySelector: (s) => (toast && /toastContainer/.test(s) ? {} : null) };
    const box = { now: t0 + since };
    const f = new Function('document', 'Date', 'setTimeout', 'showOptInCard', '_lastIn', 'box', body + '; return function (t) { showWhenCalm(t); box.lastIn = _lastIn; };')(
      doc, { now: () => box.now }, () => st.timers++, () => st.shown++, t0 + since - idle, box);
    f(t0);
    return Object.assign(st, { lastIn: box.lastIn, now: box.now });
  };
  const withToast = run(20000, 5000, true);
  ok('a toast on screen holds the card', withToast.shown === 0 && withToast.timers === 1);
  ok('…and pushes the calm moment 10 s past it (7 s ahead + the 3 s idle rule)', withToast.lastIn - withToast.now === 7000);
  const calm = run(20000, 5000, false);
  ok('no toast, calm: the card shows as before', calm.shown === 1);
}

T.done();

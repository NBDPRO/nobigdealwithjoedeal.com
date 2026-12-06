#!/usr/bin/env node
/**
 * tests/call-center-group-transcripts-2026-12-01.test.js — each call in a grouped Call Center card has its own Transcript.
 *
 * Jo, 2026-12-01: he needed the exact words of a property manager's call about an unpaid invoice, but it sat in a
 * grouped card ("2 open · latest Nov 30") and grouped cards showed only the summary and Play. A single-call card has
 * always had a "Transcript" expander; the grouped card (added in #2049, 2026-10-02) never rendered one, even though
 * every call in it is the same full phone_calls doc with its transcript loaded.
 *
 * The real view (docs/pro/js/call-center-view.js + call-center-filters-logic.js) runs in a vm over a stub window, the
 * same way tests/call-center-compact-2026-11-20.test.js runs it.
 *
 * Run: node tests/call-center-group-transcripts-2026-12-01.test.js
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8').replace(/\r\n/g, '\n');

let failed = 0;
function ok(name, cond, detail) { console.log((cond ? 'ok   ' : 'FAIL ') + name + (!cond && detail ? ' :: ' + String(detail).slice(0, 300) : '')); if (!cond) failed++; }

const H = 3600e3;
const TX_LATE = 'Joe: No Big Deal, this is Joe.\nPM: Hi, it is about the invoice for Maple Court, it is still unpaid.\nJoe: I will resend it today.';
const TX_EARLY = 'PM: Calling about <the gutter> job & the invoice.';
const TX_SOLO = 'Caller: Can you look at my roof Thursday?';
const rowsDb = {
  phone_calls: [
    // Two open calls from the same number -> one grouped card.
    { id: 'c_pm_late', userId: 'U', bucket: 'unknown', phoneDigits: '5135550142', direction: 'inbound', status: 'noted', startedAtMs: Date.now() - 2 * H, summary: 'Property manager about the unpaid invoice', durationSec: 114, storagePath: 'calls/U/c_pm_late.m4a', transcript: TX_LATE, promises: [{ who: 'jo', text: 'resend the invoice', due: 'today' }] },
    { id: 'c_pm_early', userId: 'U', bucket: 'unknown', phoneDigits: '5135550142', direction: 'inbound', status: 'noted', startedAtMs: Date.now() - 50 * H, summary: 'Earlier call about the invoice', durationSec: 60, storagePath: 'calls/U/c_pm_early.m4a', transcript: TX_EARLY, promises: [{ who: 'jo', text: 'check the invoice' }] },
    { id: 'c_pm_short', userId: 'U', bucket: 'unknown', phoneDigits: '5135550142', direction: 'inbound', status: 'short', startedAtMs: Date.now() - 60 * H, durationSec: 8, storagePath: 'calls/U/c_pm_short.m4a', urgent: true },
    // A single open call -> the ordinary card.
    { id: 'c_solo', userId: 'U', bucket: 'unknown', phoneDigits: '5135550199', contactName: 'Solo Caller', direction: 'inbound', status: 'noted', startedAtMs: Date.now() - 5 * H, summary: 'Wants a roof look', durationSec: 90, storagePath: 'calls/U/c_solo.m4a', transcript: TX_SOLO, urgent: true },
  ],
  phone_text_days: [
    // A text day from the same number joins the group; texts never show a transcript.
    { id: 't_pm', userId: 'U', bucket: 'unknown', phoneDigits: '5135550142', startedAtMs: Date.now() - 3 * H, messageCount: 2, summary: 'Texted about the invoice', transcript: 'should never render', urgent: true },
  ],
};

function boot() {
  const listeners = {};
  const view = { innerHTML: '' };
  const badge = { textContent: '', classList: { toggle() {} } };
  const mem = {};
  const document = { readyState: 'complete', addEventListener: (t, f) => { (listeners[t] = listeners[t] || []).push(f); }, querySelector: (sel) => (sel === '#view-calls .view-scroll' ? view : null), getElementById: (id) => (id === 'callsNavBadge' ? badge : null), activeElement: null };
  const win = { document, NBDTriageDeck: { open() {} }, _userClaims: {}, _user: { uid: 'U' }, _leads: [], db: {}, collection: (d, n) => n, where: () => null, orderBy: () => null, limit: () => null, query: (c) => c,
    getDocs: async (c) => ({ docs: (rowsDb[c] || []).map((r) => ({ id: r.id, data: () => Object.assign({}, r) })) }), location: { search: '', pathname: '/pro/dashboard.html', hash: '#/calls' }, _functions: {}, _httpsCallable: () => async () => ({ data: { items: [] } }),
    addEventListener: () => {}, NBDFlags: { get: (n) => (n === 'callCenterCompact' ? false : undefined), enabled: () => false },
    localStorage: { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); } } };
  const sandbox = { window: win, document, console, setTimeout, Promise, URLSearchParams, Date, Object, Array, String, Number, JSON, Math, RegExp, CSS: { escape: (s) => String(s) }, history: { replaceState() {} } };
  win.history = sandbox.history;
  vm.createContext(sandbox);
  vm.runInContext(read('docs/pro/js/call-center-filters-logic.js'), sandbox);
  vm.runInContext(read('docs/pro/js/call-center-view.js'), sandbox);
  const clickEl = (attrs) => ({ closest: (sel) => (sel === '[data-cc]' ? { getAttribute: (a) => (a in attrs ? attrs[a] : null), closest: () => true } : null) });
  return { CC: win.NBDCallCenter, view, click(attrs) { (listeners.click || []).forEach((f) => f({ target: clickEl(attrs) })); } };
}
const escHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const count = (s, re) => (s.match(re) || []).length;
// The <li> for one call inside a grouped card.
// (Items nest a promise <ul>, so cut at the next call's <li>, else at the group's own cc-attach slot.)
const groupItem = (h, id) => {
  const i = h.indexOf('<li class="cc-group-call" data-call-id="' + id + '"');
  if (i < 0) return '';
  const next = h.indexOf('<li class="cc-group-call" ', i + 1);
  const end = h.indexOf('<div class="cc-attach"', i);
  return h.slice(i, next !== -1 && next < end ? next : end);
};
// A whole single-call card.
const card = (h, id) => { const i = h.indexOf('<div class="panel pc-card cc-card" data-call-id="' + id + '"'); return i < 0 ? '' : h.slice(i, h.indexOf('data-cc-status="' + id + '"', i)); };

(async () => {
  const v = boot();
  await v.CC.reload();
  v.click({ 'data-cc': 'filter', 'data-arg': 'attention' });
  const h = v.view.innerHTML;

  console.log('grouped card');
  ok('the same-number calls render as one grouped card', /class="panel pc-card cc-card cc-group"/.test(h) && /4 open · latest/.test(h), (h.match(/\d+ open · latest[^<]*/) || [''])[0]);
  const late = groupItem(h, 'c_pm_late');
  const early = groupItem(h, 'c_pm_early');
  const short = groupItem(h, 'c_pm_short');
  const text = groupItem(h, 't_pm');
  ok('each grouped call is found', !!late && !!early && !!short && !!text);
  ok('the latest call has its own Transcript expander with its own words', /<details class="pc-transcript"><summary>Transcript<\/summary>/.test(late) && late.indexOf(escHtml(TX_LATE)) !== -1, late);
  ok('the earlier call has its own Transcript, not the latest one\'s', early.indexOf(escHtml(TX_EARLY)) !== -1 && early.indexOf(escHtml(TX_LATE)) === -1, early);
  ok('the transcript is escaped (no raw <the gutter> tag)', early.indexOf('<the gutter>') === -1 && early.indexOf('&lt;the gutter&gt; job &amp; the invoice') !== -1);
  ok('it sits under that call\'s summary and Play', late.indexOf('pc-summary') < late.indexOf('pc-transcript') && late.indexOf('data-cc="play" data-id="c_pm_late"') < late.indexOf('pc-transcript'));
  ok('a call with no transcript shows no expander', short.indexOf('pc-transcript') === -1, short);
  ok('a text day never shows one', text.indexOf('pc-transcript') === -1 && h.indexOf('should never render') === -1, text);
  const groupHtml = h.slice(h.indexOf('cc-group"'), h.indexOf('<div class="cc-attach"', h.indexOf('cc-group"')));
  ok('exactly one expander per transcribed call in the group (2), no inline handlers', count(groupHtml, /class="pc-transcript"/g) === 2 && !/<details[^>]* on\w+=/.test(h), count(groupHtml, /class="pc-transcript"/g));

  console.log('single-call card unchanged');
  const solo = card(h, 'c_solo');
  ok('the single card is still the ordinary card (not a group)', !!solo && solo.indexOf('cc-group') === -1, solo.slice(0, 200));
  ok('...with the same Transcript markup it always had, after the audio slot', solo.indexOf('<div class="pc-audio" data-cc-audio="c_solo"></div><details class="pc-transcript"><summary>Transcript</summary><div class="pc-transcript-body">' + escHtml(TX_SOLO) + '</div></details><div class="pc-meta pc-status" ') !== -1 || (h.indexOf('<div class="pc-audio" data-cc-audio="c_solo"></div><details class="pc-transcript"><summary>Transcript</summary><div class="pc-transcript-body">' + escHtml(TX_SOLO) + '</div></details><div class="pc-meta pc-status" data-cc-status="c_solo">') !== -1));

  console.log('All tab (single cards for every call)');
  v.click({ 'data-cc': 'filter', 'data-arg': 'all' });
  const a = v.view.innerHTML;
  ok('every transcribed call has exactly one expander on All (3 calls)', count(a, /class="pc-transcript"/g) === 3, count(a, /class="pc-transcript"/g));

  console.log(failed ? '\n' + failed + ' FAILED' : '\nall passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

/**
 * visit-outcomes-2026-12-29.test.js: a past visit can be given an outcome, and that clears the nag (ADD-08).
 * Runs the real smart-calendar.js and appt-outcome.js with a small stand-in for the page and Firestore.
 * The write rule itself is proven in firestore-rules.appt-outcome-2026-12-29.test.js (emulator).
 * Run: node tests/visit-outcomes-2026-12-29.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { ok, section, done } = require('./lib/src-kit').suite('Visit outcomes');
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8').replace(/\r\n/g, '\n');
const AO = require('../docs/pro/js/appt-outcome.js');

// A slot, its list and the page's click listener: just enough of a DOM for one row.
function page(opts) {
  const o = opts || {}, listeners = {}, writes = [];
  const head = { textContent: '' };
  const list = { querySelector: () => head, querySelectorAll: () => ({ length: slot.dataset.aoSaved ? 0 : 1 }) };
  const slot = {
    dataset: { scOutcome: 'bk1' }, innerHTML: '', insertAdjacentHTML(w, h) { this.innerHTML += h; }, querySelectorAll: () => [],
    closest: (s) => (s === '[data-sc-outcome-list]' ? list : slot)
  };
  const host = { querySelectorAll: () => [slot] };
  const win = {
    document: { addEventListener: (t, f) => { listeners[t] = f; } }, navigator: { onLine: o.offline !== true },
    _user: { uid: 'rep1' }, _userClaims: o.claims || {}, _db: {}, console,
    doc: (db, ...p) => p.join('/'), serverTimestamp: () => 'SERVER_TIME',
    updateDoc: (ref, patch) => { writes.push([ref, patch]); return o.offline ? new Promise(() => {}) : o.fail ? Promise.reject(Object.assign(new Error('x'), { code: o.fail })) : Promise.resolve(); }
  };
  vm.runInNewContext(read('docs/pro/js/appt-outcome.js'), { window: win, console: { warn() {} }, Promise });
  win.NBDApptOutcome.fill(host);
  const tap = async (attr, val) => {
    const t = { closest: (s) => (s === '[data-sc-outcome]' ? slot : t), hasAttribute: (a) => a === attr, getAttribute: () => val };
    listeners.click({ target: t }); await new Promise((r) => setImmediate(r));
  };
  return { slot, head, writes, tap };
}

(async () => {
  section('One tap');
  let p = page();
  ok('six buttons, in plain words', AO.OUTCOMES.map((o) => o[1]).join('|') === 'Went, no decision|Estimate given|Signed|Not home|Rescheduled|Cancelled' && (p.slot.innerHTML.match(/data-ao-set/g) || []).length === 6);
  await p.tap('data-ao-set', 'signed');
  ok('one write, on the appointment and nothing else', p.writes.length === 1 && p.writes[0][0] === 'appointments/bk1');
  ok('...the outcome, when and who: no stage, status or lead field', JSON.stringify(p.writes[0][1]) === '{"outcome":"signed","outcomeAt":"SERVER_TIME","outcomeBy":"rep1"}', JSON.stringify(p.writes[0][1]));
  ok('the row says what was saved and the count clears', /✓ Signed/.test(p.slot.innerHTML) && p.head.textContent === '✓ Every past appointment has an outcome', p.head.textContent);
  await p.tap('data-ao-change');
  ok('Change brings the buttons back', /data-ao-set="not_home"/.test(p.slot.innerHTML) && /1 past appointment needs an outcome/.test(p.head.textContent));
  await p.tap('data-ao-set', 'made_up');
  ok('an unknown outcome writes nothing', p.writes.length === 1);

  section('When it cannot save');
  p = page({ fail: 'unavailable' }); await p.tap('data-ao-set', 'not_home');
  ok('a failed save says so and keeps the buttons', /Not saved/.test(p.slot.innerHTML) && /data-ao-set/.test(p.slot.innerHTML) && !p.slot.dataset.aoSaved);
  p = page({ fail: 'permission-denied' }); await p.tap('data-ao-set', 'not_home');
  ok('someone else\'s visit gets a plain reason', /Only the person this visit was booked with/.test(p.slot.innerHTML));
  p = page({ offline: true }); await p.tap('data-ao-set', 'not_home');
  ok('no signal: it is queued on the phone and says so', /saves when you have signal/.test(p.slot.innerHTML) && p.writes.length === 1);
  ok('a viewer gets no buttons', page({ claims: { role: 'viewer' } }).slot.innerHTML === '');

  section('The Schedule page');
  const noop = () => {}, loads = [];
  const win = { addEventListener: noop, ScriptLoader: { load: (u) => { loads.push(u); return Promise.resolve(); } }, NBDApptOutcome: { fill: (h) => { h.filled = true; } } };
  const ctx = { window: win, document: { addEventListener: noop, getElementById: () => null }, console, setTimeout, clearTimeout, Intl };
  vm.runInNewContext(read('docs/pro/js/smart-calendar.js'), ctx);
  const S = win.NBDSchedule, H = 3600000, past = { id: 'a"1', title: 'Inspection', status: 'booked', startTime: Date.now() - 2 * H, endTime: Date.now() - H };
  ok('a flagged row today carries a slot for the buttons, id escaped', /data-sc-outcome="a&quot;1"/.test(S.renderApptRow(past)));
  ok('an upcoming one does not', !/data-sc-outcome/.test(S.renderApptRow({ id: 'b', status: 'booked', startTime: Date.now() + H, endTime: Date.now() + 2 * H })));
  ok('the past list carries one per visit', (S.renderNeedsOutcome([past, Object.assign({}, past, { id: 'c' })]).match(/data-sc-outcome="/g) || []).length === 2);
  ok('every outcome a tap can save stops the nag', AO.OUTCOMES.every((o) => S.apptNeedsOutcome(Object.assign({ outcome: o[0] }, past)) === false) && S.apptNeedsOutcome(past) === true);

  section('Kept in step');
  const rule = read('firestore.rules').split('match /appointments/{bookingId}')[1].slice(0, 900);
  ok('the rule allows exactly these outcomes', AO.OUTCOMES.map((o) => "'" + o[0] + "'").join(', ') === rule.match(/outcome in \[([^\]]*)\]/)[1]);
  ok('Cal.com moving the same booking starts the new slot without an outcome', /BOOKING_RESCHEDULED' \? \{ reminderSentAt[^}]*outcome: FieldValue\.delete\(\)/.test(read('functions/integrations/calcom.js')));
  done();
})();

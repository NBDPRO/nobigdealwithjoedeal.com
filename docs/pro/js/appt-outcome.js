/**
 * appt-outcome.js: one tap says how a past visit went (ADD-08, 2026-12-29).
 *
 * The Schedule view has flagged past appointments that "need an outcome" since 2026-10-03, but nothing could
 * record one, so the list never cleared. smart-calendar.js leaves a slot ([data-sc-outcome="<appointment id>"])
 * on every appointment it flags and loads this file only when there is one. This file fills the slot with six
 * buttons. A tap writes three fields on the appointment (firestore.rules allows no others):
 *   outcome (one of the keys below), outcomeAt (server time), outcomeBy (who tapped)
 * It never moves the customer's stage, changes the booking, or sends anything.
 * window.NBDApptOutcome; the pure half is require()-able for tests/appt-outcome-2026-12-29.test.js.
 */
(function (root) {
  'use strict';

  // The keys are also listed in firestore.rules (match /appointments); the test compares the two.
  var OUTCOMES = [
    ['no_decision', 'Went, no decision'],
    ['estimate_given', 'Estimate given'],
    ['signed', 'Signed'],
    ['not_home', 'Not home'],
    ['rescheduled', 'Rescheduled'],
    ['cancelled', 'Cancelled']
  ];
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
  }
  function label(key) {
    for (var i = 0; i < OUTCOMES.length; i++) if (OUTCOMES[i][0] === key) return OUTCOMES[i][1];
    return '';
  }
  function buttonsHtml(note) {
    return '<div class="sc-outcome-btns" role="group" aria-label="How did this visit go?">' + OUTCOMES.map(function (o) {
      return '<button type="button" class="sc-outcome-btn" data-ao-set="' + o[0] + '">' + esc(o[1]) + '</button>';
    }).join('') + '</div><div class="sc-outcome-note" role="status">' + esc(note || '') + '</div>';
  }
  function savedHtml(key, note) {
    return '<div class="sc-outcome-saved" role="status">✓ ' + esc(label(key)) + (note ? ' · ' + esc(note) : '') +
      ' <button type="button" class="sc-outcome-open" data-ao-change>Change</button></div>';
  }
  function headText(left) {
    return left ? '⚠ ' + left + ' past appointment' + (left === 1 ? '' : 's') + ' need' + (left === 1 ? 's' : '') + ' an outcome'
      : '✓ Every past appointment has an outcome';
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { OUTCOMES: OUTCOMES, label: label, buttonsHtml: buttonsHtml, savedHtml: savedHtml, headText: headText };
  if (!root || !root.document || root.NBDApptOutcome) return;

  // A viewer reads and never writes (the rules say the same).
  function canWrite() { return !!(root._user && root._user.uid) && (root._userClaims || {}).role !== 'viewer'; }

  function fill(host) {
    if (!host || !canWrite()) return;
    host.querySelectorAll('[data-sc-outcome]').forEach(function (slot) {
      if (slot.dataset.aoReady) return;
      slot.dataset.aoReady = '1';
      slot.insertAdjacentHTML('beforeend', buttonsHtml());
    });
  }

  function recount(slot) {
    var list = slot.closest('[data-sc-outcome-list]');
    var head = list && list.querySelector('.sc-outcome-head');
    if (head) head.textContent = headText(list.querySelectorAll('[data-sc-outcome]:not([data-ao-saved])').length);
  }

  async function save(slot, key) {
    if (!label(key) || slot.dataset.aoBusy) return;
    slot.dataset.aoBusy = '1';
    slot.querySelectorAll('button').forEach(function (b) { b.disabled = true; });
    try {
      var write = root.updateDoc(root.doc(root._db || root.db, 'appointments', slot.dataset.scOutcome),
        { outcome: key, outcomeAt: root.serverTimestamp(), outcomeBy: root._user.uid });
      // With no signal the write waits in the phone's own queue and its promise does not settle, so do not wait for it.
      var offline = !!(root.navigator && root.navigator.onLine === false);
      if (offline) write.catch(function (e) { console.warn('[appt-outcome] queued save refused', e && e.code); });
      else await write;
      slot.innerHTML = savedHtml(key, offline ? 'on this phone, saves when you have signal' : '');
      slot.dataset.aoSaved = key;
    } catch (e) {
      console.warn('[appt-outcome] save failed', e && e.code);
      slot.innerHTML = buttonsHtml(e && e.code === 'permission-denied' ? 'Only the person this visit was booked with can mark it.' : 'Not saved. Check your connection and tap again.');
    }
    delete slot.dataset.aoBusy;
    recount(slot);
  }

  root.document.addEventListener('click', function (ev) {
    var t = ev.target && ev.target.closest ? ev.target.closest('[data-ao-set],[data-ao-change]') : null;
    var slot = t && t.closest('[data-sc-outcome]');
    if (!slot) return;
    if (t.hasAttribute('data-ao-change')) { delete slot.dataset.aoSaved; slot.innerHTML = buttonsHtml(); recount(slot); return; }
    save(slot, t.getAttribute('data-ao-set'));
  });

  root.NBDApptOutcome = { fill: fill, OUTCOMES: OUTCOMES };
})(typeof window !== 'undefined' ? window : null);

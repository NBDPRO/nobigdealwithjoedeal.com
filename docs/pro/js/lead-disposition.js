/**
 * lead-disposition.js — the customer page's "Where it stands" block (2026-12-17).
 *
 * Every lead can carry the same three answers, picked from fixed lists so they
 * can be counted later:
 *
 *   leads/{id}.disposition = {
 *     outcome        working | booked | estimate_sent | sold | lost | no_contact | not_a_fit | spam | null
 *     objection      none | price | competitor | no_damage | no_response | insurance_denied |
 *                    timing | financing | talk_it_over | renter | out_of_area | wrong_service | other | null
 *     objectionNote  short text (<= 300), needed only for "other"
 *     nextStep       a next-step-logic.js action key, or 'none' (closed out), or null
 *     by, at         who saved it, when (server time)
 *   }
 *   leads/{id}.followUp  the next step's date: the SAME 'YYYY-MM-DD' field the
 *                        follow-up deck, the No next step card and the board's
 *                        date picker read and write. Written only when changed.
 *
 * Optional to fill: an empty block saves, and nothing here blocks a lead save or
 * a stage move. The one check is the lost-reason rule it shares: an "Other"
 * objection needs a short note. The objection keys that overlap the required
 * lost reason (numbers-logic.js LOST_REASONS) are the same keys and labels, so
 * a lost lead's reason fills the objection in, and an objection saved on a lost
 * lead that has no reason yet also fills the lost reason (lostReasonFields'
 * shape) so the losses report counts it. It never moves a stage.
 *
 * Internal only: rep-side customer page, no customer-facing surface. Writes the
 * rep's own lead (the ordinary lead update rule; no new rule). CSP-safe:
 * delegated listeners, classes from css/numbers.css (cn-*). Mounts into
 * #dispositionPanel (customer.html).
 *
 * Pure logic is exported for tests (module.exports under Node).
 */
(function (root) {
  'use strict';

  // ── pure ─────────────────────────────────────────────────────────────
  var NOTE_MAX = 300;
  var OUTCOMES = [
    { key: 'working', label: 'Still working it' },
    { key: 'booked', label: 'Roof check booked' },
    { key: 'estimate_sent', label: 'Estimate sent' },
    { key: 'sold', label: 'Sold' },
    { key: 'lost', label: 'Lost' },
    { key: 'no_contact', label: 'Never reached them' },
    { key: 'not_a_fit', label: 'Not a fit' },
    { key: 'spam', label: 'Spam or duplicate' },
  ];
  // The first six after 'none' are numbers-logic.js LOST_REASONS (same keys, same labels; a test pins it).
  var OBJECTIONS = [
    { key: 'none', label: 'No objection' },
    { key: 'price', label: 'Price' },
    { key: 'competitor', label: 'Went with someone else' },
    { key: 'no_damage', label: 'No damage' },
    { key: 'no_response', label: 'No response' },
    { key: 'insurance_denied', label: 'Insurance denied' },
    { key: 'timing', label: 'Not ready yet' },
    { key: 'financing', label: 'Needs financing' },
    { key: 'talk_it_over', label: 'Needs to talk it over' },
    { key: 'renter', label: 'Renter, not the owner' },
    { key: 'out_of_area', label: 'Out of our area' },
    { key: 'wrong_service', label: 'Work we don\'t do' },
    { key: 'other', label: 'Other' },
  ];
  var LOST_KEYS = ['price', 'competitor', 'no_damage', 'no_response', 'insurance_denied', 'other'];
  // next-step-logic.js ACTIONS (same keys, same labels; a test pins it), then 'none'.
  var NEXT_STEPS = [
    { key: 'call_back', label: 'Call back' },
    { key: 'text_back', label: 'Text back' },
    { key: 'schedule_inspection', label: 'Schedule inspection' },
    { key: 'send_estimate', label: 'Start estimate' },
    { key: 'follow_up_estimate', label: 'Follow up on estimate' },
    { key: 'schedule_job', label: 'Schedule the job' },
    { key: 'meet_adjuster', label: 'Set adjuster meeting' },
    { key: 'collect_payment', label: 'Collect payment' },
    { key: 'ask_review', label: 'Ask for a review' },
    { key: 'ask_referral', label: 'Ask for a referral' },
    { key: 'order_materials', label: 'Order materials' },
    { key: 'none', label: 'Nothing, closed out' },
  ];

  function keysOf(list) { return list.map(function (x) { return x.key; }); }
  function labelIn(list, key) {
    for (var i = 0; i < list.length; i++) if (list[i].key === key) return list[i].label;
    return '';
  }
  function validIn(list, key) { return typeof key === 'string' && !!labelIn(list, key); }
  function cleanNote(n) {
    var s = String(n == null ? '' : n).replace(/\s+/g, ' ').trim();
    return s.length > NOTE_MAX ? s.slice(0, NOTE_MAX) : s;
  }
  /** 'YYYY-MM-DD' of a real calendar day, else ''. */
  function ymdOf(v) {
    var s = String(v == null ? '' : v).slice(0, 10);
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    if (!m) return '';
    var d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3] ? s : '';
  }
  function canonStage(raw) { return String(raw == null ? '' : raw).trim().toLowerCase().replace(/[\s-]+/g, '_'); }
  /** Lost by its stage role or stage key (the board's own test reads the same two fields). */
  function isLostStage(lead) {
    if (!lead) return false;
    var role = lead._stageRole || lead.stageRole;
    if (role === 'lost') return true;
    var k = canonStage(lead._stageKey || lead.stage);
    return k === 'lost' || k === 'closed_lost';
  }

  /**
   * What the block shows: the saved answers, or for a lost lead with none yet,
   * its lost reason (prefilled, not saved until the rep taps Save).
   */
  function viewModel(lead) {
    var l = lead || {}, d = l.disposition && typeof l.disposition === 'object' ? l.disposition : {};
    var vm = {
      outcome: validIn(OUTCOMES, d.outcome) ? d.outcome : '',
      objection: validIn(OBJECTIONS, d.objection) ? d.objection : '',
      objectionNote: typeof d.objectionNote === 'string' ? cleanNote(d.objectionNote) : '',
      nextStep: validIn(NEXT_STEPS, d.nextStep) ? d.nextStep : '',
      nextStepDate: ymdOf(l.followUp),
      saved: !!(d.outcome || d.objection || d.nextStep),
      prefilled: false,
    };
    if (isLostStage(l)) {
      if (!vm.outcome) { vm.outcome = 'lost'; vm.prefilled = true; }
      if (!vm.objection && validIn(OBJECTIONS, l.lostReasonKey)) {
        vm.objection = l.lostReasonKey;
        if (!vm.objectionNote && typeof l.lostReasonNote === 'string') vm.objectionNote = cleanNote(l.lostReasonNote);
        vm.prefilled = true;
      }
    }
    return vm;
  }

  /** null when the choice can be saved, else the one-line problem. Empty answers are fine. */
  function validate(choice) {
    var c = choice || {};
    if (c.outcome && !validIn(OUTCOMES, c.outcome)) return 'Pick an outcome from the list.';
    if (c.objection && !validIn(OBJECTIONS, c.objection)) return 'Pick an objection from the list.';
    if (c.nextStep && !validIn(NEXT_STEPS, c.nextStep)) return 'Pick a next step from the list.';
    if (c.objection === 'other' && !cleanNote(c.objectionNote)) return 'Add a short note for "Other".';
    if (c.nextStepDate && !ymdOf(c.nextStepDate)) return 'Pick a real date for the next step.';
    return null;
  }

  /**
   * The Firestore patch for a save, or null when it cannot be saved.
   * `ts` is serverTimestamp() in the browser. followUp only when the date changed;
   * the lost reason only for a lost lead that has none and an objection that is one.
   */
  function patchFor(choice, lead, uid, ts) {
    if (validate(choice) || !uid) return null;
    var c = choice || {}, l = lead || {};
    var objection = c.objection || null, note = objection ? cleanNote(c.objectionNote) : '';
    var p = {
      disposition: {
        outcome: c.outcome || null,
        objection: objection,
        objectionNote: note || null,
        nextStep: c.nextStep || null,
        by: uid,
        at: ts,
      },
    };
    var date = ymdOf(c.nextStepDate), had = ymdOf(l.followUp);
    if (date !== had) p.followUp = date;
    if (isLostStage(l) && !l.lostReasonKey && !String(l.lostReason || '').trim() && objection && LOST_KEYS.indexOf(objection) !== -1) {
      var label = labelIn(OBJECTIONS, objection);
      p.lostReasonKey = objection;
      p.lostReason = note ? (label + ' — ' + note).slice(0, NOTE_MAX) : label;
      p.lostReasonNote = note || null;
    }
    return p;
  }

  var pure = {
    OUTCOMES: OUTCOMES, OBJECTIONS: OBJECTIONS, NEXT_STEPS: NEXT_STEPS, LOST_KEYS: LOST_KEYS, NOTE_MAX: NOTE_MAX,
    OUTCOME_KEYS: keysOf(OUTCOMES), OBJECTION_KEYS: keysOf(OBJECTIONS), NEXT_STEP_KEYS: keysOf(NEXT_STEPS),
    labelIn: labelIn, ymdOf: ymdOf, isLostStage: isLostStage, viewModel: viewModel, validate: validate, patchFor: patchFor,
  };
  if (typeof module !== 'undefined' && module.exports) { module.exports = pure; }
  if (!root || !root.document) return;

  // ── browser ──────────────────────────────────────────────────────────
  var w = root, doc = root.document;
  if (w.NBDLeadDisposition) return;

  var state = { leadId: null, dirty: false, saving: false };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
  }
  function toast(m, t) { if (typeof w.showToast === 'function') w.showToast(m, t || 'info'); }
  function lead() { return w._currentLead || w._leadDoc || null; }
  function host() { return doc.getElementById('dispositionPanel'); }
  function uid() { return (w._user && w._user.uid) || (w.auth && w.auth.currentUser && w.auth.currentUser.uid) || null; }

  function selectHtml(field, list, value, label) {
    return '<label class="cn-item"><span class="cn-label">' + esc(label) + '</span>' +
      '<select class="cn-sel" data-disp="' + field + '" aria-label="' + esc(label) + '">' +
      '<option value="">Not set</option>' +
      list.map(function (o) { return '<option value="' + esc(o.key) + '"' + (o.key === value ? ' selected' : '') + '>' + esc(o.label) + '</option>'; }).join('') +
      '</select></label>';
  }

  function render(force) {
    var el = host(), l = lead();
    if (!el) return;
    // The host sits inside the "Where it stands" phone fold (customer.html), which
    // carries the panel chrome and the title; it shows once there is a lead.
    var fold = el.closest ? el.closest('details') : null;
    if (fold) fold.hidden = !l;
    if (!l) { el.innerHTML = ''; el.classList.remove('panel'); return; }
    var id = w._customerId || l.id || null;
    // A refresh must not wipe answers the rep is still choosing.
    if (!force && state.dirty && state.leadId === id) return;
    state.leadId = id; state.dirty = false;
    var vm = viewModel(l), dis = state.saving ? ' disabled' : '';
    if (!fold) el.classList.add('panel');
    el.innerHTML = (fold ? '' : '<div class="panel-title">Where it stands</div>') +
      (vm.prefilled ? '<p class="cn-val">Filled in from the lost reason. Tap Save to keep it.</p>' : '') +
      '<div class="cn-grid">' +
      selectHtml('outcome', OUTCOMES, vm.outcome, 'Outcome') +
      selectHtml('objection', OBJECTIONS, vm.objection, 'Main objection') +
      '<label class="cn-item"><span class="cn-label">Objection note (needed for Other)</span>' +
      '<input type="text" class="cn-sel" data-disp="objectionNote" maxlength="' + NOTE_MAX + '" value="' + esc(vm.objectionNote) + '" aria-label="Objection note"></label>' +
      selectHtml('nextStep', NEXT_STEPS, vm.nextStep, 'Next step') +
      '<label class="cn-item"><span class="cn-label">Next step date</span>' +
      '<input type="date" class="cn-date" data-disp="nextStepDate" value="' + esc(vm.nextStepDate) + '" aria-label="Next step date"></label>' +
      '</div><div class="cn-row"><button type="button" class="cn-btn" data-disp-act="save"' + dis + '>Save</button>' +
      '<span class="cn-val">Optional. The date is the follow-up date.</span></div>';
  }

  function read() {
    var el = host(), out = {};
    if (!el) return out;
    ['outcome', 'objection', 'objectionNote', 'nextStep', 'nextStepDate'].forEach(function (f) {
      var inp = el.querySelector('[data-disp="' + f + '"]');
      out[f] = inp ? String(inp.value || '').trim() : '';
    });
    return out;
  }

  async function save() {
    var l = lead(), id = w._customerId || (l && l.id);
    if (state.saving || !l || !id) return false;
    if (!w.updateDoc || !w.doc || !w.db) { toast('Could not save: the page is not ready, reload and try again', 'error'); return false; }
    if (w.NBDRole && typeof w.NBDRole.guard === 'function' && !w.NBDRole.guard()) return false;
    var choice = read(), problem = validate(choice);
    if (problem) { toast(problem, 'error'); return false; }
    var ts = typeof w.serverTimestamp === 'function' ? w.serverTimestamp() : new Date();
    var patch = patchFor(choice, l, uid(), ts);
    if (!patch) { toast('Could not save: sign in again and retry', 'error'); return false; }
    state.saving = true;
    try {
      await w.updateDoc(w.doc(w.db, 'leads', id), Object.assign({}, patch, { updatedAt: ts }));
    } catch (e) {
      state.saving = false;
      toast('Could not save: ' + ((e && (e.code || e.message)) || 'error'), 'error');
      return false;
    }
    state.saving = false;
    [w._currentLead, w._leadDoc].forEach(function (o) { if (o) Object.assign(o, patch); });
    toast('Saved', 'success');
    render(true);
    return true;
  }

  doc.addEventListener('change', function (e) {
    var t = e.target;
    if (t && t.closest && t.closest('#dispositionPanel') && t.getAttribute && t.getAttribute('data-disp')) state.dirty = true;
  });
  doc.addEventListener('input', function (e) {
    var t = e.target;
    if (t && t.closest && t.closest('#dispositionPanel') && t.getAttribute && t.getAttribute('data-disp')) state.dirty = true;
  });
  doc.addEventListener('click', function (e) {
    var b = e.target && e.target.closest ? e.target.closest('#dispositionPanel [data-disp-act]') : null;
    if (!b || b.getAttribute('data-disp-act') !== 'save') return;
    save().catch(function (err) { state.saving = false; toast('Could not save: ' + ((err && err.message) || 'error'), 'error'); });
  });
  w.addEventListener('nbd:data-refreshed', function () { try { render(false); } catch (_) { /* next refresh */ } });
  // First paint: the lead loads before the page fires nbd:data-refreshed.
  var tries = 0;
  var timer = setInterval(function () { if (lead() || ++tries > 40) { clearInterval(timer); render(false); } }, 500);

  w.NBDLeadDisposition = { render: render, save: save, _pure: pure };
})(typeof window !== 'undefined' ? window : null);

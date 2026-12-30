/**
 * next-step-actions.js - what one tap on a next-step button does (2026-12-03).
 *
 * Shared by the Call Center card (call-center-view.js) and Home's opened Today
 * card (today-card-detail.js), so the gates live in ONE place:
 *   - every action opens the CRM's own flow (estimate builder, invoice
 *     reminder, lead editor, materials list); nothing is sent from here
 *   - a review text: paid in full, not asked before, and an nbdConfirm (the
 *     installed app answers a native confirm() YES by itself)
 *   - a referral goes through NBDPhoneShare (consent check, the user sends it)
 *     and names no dollar amount (Kentucky caps insurance-job referral bonuses)
 *   - a calendar write happens only after the user picked a time (addEvent)
 *
 * run(o): o = { action, leadId, lead, phone ('+1…'), say(text) }. Returns
 * 'schedule' for schedule_inspection / meet_adjuster: the caller shows its date
 * box, then calls addEvent. Errors are said, never thrown.
 */
(function () {
  'use strict';
  if (typeof window === 'undefined' || window.NBDNextStepActions) return;
  var w = window;
  var LEAD_EVENTS_JS = '/pro/js/lead-events.js?v=3';
  var SCHED_TITLE = { schedule_inspection: 'Inspection', meet_adjuster: 'Adjuster meeting' };
  var NEEDS_LEAD = { schedule_inspection: 1, meet_adjuster: 1, schedule_job: 1, send_estimate: 1, collect_payment: 1, ask_review: 1, ask_referral: 1, order_materials: 1 };

  function nameOf(l) { return l ? (((l.firstName || '') + ' ' + (l.lastName || '')).trim() || l.address || 'Customer') : 'this customer'; }
  // A Firestore Timestamp, {seconds}, a number or a date string → ms (0 when none).
  function tsMs(v) { if (!v) return 0; if (typeof v === 'number') return v; if (typeof v.toMillis === 'function') return v.toMillis(); if (typeof v.seconds === 'number') return v.seconds * 1000; var t = Date.parse(v); return isFinite(t) ? t : 0; }

  async function run(o) {
    var say = typeof o.say === 'function' ? o.say : function () {};
    var action = o.action, leadId = o.leadId, lead = o.lead, name = nameOf(lead);
    if (NEEDS_LEAD[action] && !lead) { say('This needs a customer first.'); return 'needs_lead'; }
    try {
      if (SCHED_TITLE[action]) return 'schedule';
      if (action === 'schedule_job') {
        if (typeof w.editLead !== 'function') throw new Error('The customer editor is not loaded. Reload the page and try again.');
        w.editLead(leadId); say('Set the job date in ' + name + '\'s details, then Save.'); return;
      }
      if (action === 'send_estimate') {
        if (typeof w.openEstimateV2Builder !== 'function') throw new Error('The estimate builder could not load. Try again in a moment.');
        w.openEstimateV2Builder({ leadId: leadId }); return;
      }
      if (action === 'collect_payment') {
        var IP = w.InvoicePipeline;
        if (!IP || typeof IP.loadLeadInvoices !== 'function') throw new Error('Invoices could not load. Try again in a moment.');
        say('Looking for an unpaid invoice…');
        var invs = (await IP.loadLeadInvoices(leadId) || []).filter(function (v) { return IP.isOwedInvoice(v); });
        if (!invs.length) { say('No unpaid invoice on ' + name + '. Create one from their page.'); return; }
        if (!w.NBDInvoiceReminder && w.ScriptLoader) await w.ScriptLoader.loadBundle('money');
        if (!w.NBDInvoiceReminder) throw new Error('The payment reminder could not load. Try again in a moment.');
        say(invs.length > 1 ? name + ' owes on ' + invs.length + ' invoices; this is the first.' : '');
        await w.NBDInvoiceReminder.open(invs[0].id); return;
      }
      if (action === 'ask_review') {
        var RE = w.ReviewEngine;
        if (!RE || typeof RE.sendReviewSMS !== 'function') throw new Error('Reviews could not load. Try again in a moment.');
        if (typeof RE.paidInFullFor === 'function' && !RE.paidInFullFor(lead)) { say(name + ' has not paid in full yet. Ask for the review after the final payment.'); return; }
        if (lead.reviewRequested) { say('A review was already requested from ' + name + '.'); return; }
        var ask = w.nbdConfirm || function (m) { return Promise.resolve(w.confirm(m)); };
        if (!(await ask('Text ' + name + ' your review link now?'))) return;
        say('Sending…');
        var sent = await RE.sendReviewSMS(leadId);
        say(sent ? 'Review link texted to ' + name + '.' : 'The review text did not go out. Check their phone number and texting permission.');
        return;
      }
      if (action === 'ask_referral') {
        var RE2 = w.ReviewEngine, PS = w.NBDPhoneShare;
        if (!RE2 || typeof RE2.referralLinkFor !== 'function' || !PS || typeof PS.share !== 'function') throw new Error('Referrals could not load. Try again in a moment.');
        var url = await RE2.referralLinkFor(leadId);
        if (!url) { say('Could not make a referral link for ' + name + '.'); return; }
        var r = await PS.share({ text: 'Thanks again for trusting us with your home. If a friend or neighbor needs help, this link gets them straight to me:', url: url, phone: o.phone || '', leadId: leadId, source: 'call-next-step-referral', preferSms: true });
        if (r && r.blocked) say('Not sent: ' + name + ' has not agreed to texts, or asked us to stop.');
        return;
      }
      if (action === 'order_materials') {
        var ests = (w._estimates || []).filter(function (e) { return e && e.leadId === leadId && Array.isArray(e.rows) && e.rows.length; });
        ests.sort(function (a, b) { return tsMs(b.updatedAt || b.createdAt) - tsMs(a.updatedAt || a.createdAt); });
        if (!ests.length) { say('No saved estimate for ' + name + ' to build a materials list from.'); return; }
        if (!w.NBDMaterials || typeof w.NBDMaterials.open !== 'function') throw new Error('The materials list could not load. Try again in a moment.');
        w.NBDMaterials.open(ests[0], lead); return;
      }
    } catch (e) {
      say((e && e.message) || 'That did not work. Try again.');
    }
  }

  // The CRM's one appointment writer (lead-events.js: a leads/{id}/tasks event
  // the Schedule view, calendar and timeline all show). Throws on failure: the
  // caller keeps its date box open and says so.
  async function addEvent(o, when, action) {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(String(when || ''))) throw new Error('Pick a date and time first.');
    // Adjuster contact waits for the homeowner's claim date (J-122, crm-stages.js claimHold).
    var hold = action === 'meet_adjuster' && w.NBDClaimGate ? w.NBDClaimGate.hold(o.lead) : '';
    if (hold) throw new Error(hold);
    if (!w.NBDLeadEvents && w.ScriptLoader) await w.ScriptLoader.load(LEAD_EVENTS_JS);
    if (!w.NBDLeadEvents) throw new Error('The calendar could not load. Try again in a moment.');
    var title = SCHED_TITLE[action] || 'Appointment';
    await w.NBDLeadEvents.add(o.leadId, { title: title + ' · ' + nameOf(o.lead), when: when, notes: o.why ? String(o.why) : '', source: 'call-next-step' });
    return title + ' is on the calendar.';
  }

  w.NBDNextStepActions = { run: run, addEvent: addEvent, NEEDS_LEAD: NEEDS_LEAD, SCHED_TITLE: SCHED_TITLE, tsMs: tsMs };
  if (typeof module !== 'undefined' && module.exports) module.exports = w.NBDNextStepActions;
})();

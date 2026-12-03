/**
 * next-step-logic.js - the ONE "what to do next" for a customer (call next step, 2026-12-03; no DOM, no Firestore).
 *
 * Jo chose one shared brain: the call center, the customer page, Home and Smart Follow-up all ask this file, so they
 * never disagree about what comes next. Two sources, in order:
 *
 *   1. The AI's next step on a call (functions/call-center-logic.js sanitizeNextStep, stored as phone_calls.nextStep):
 *      an action from a fixed list, a one-sentence "why" grounded in the call, an optional by-date. It counts only while
 *      the call is open (noted, not handled, not personal) and recent, and not after the lead has moved stage since.
 *   2. Rules over the lead itself (leadRules below) for a customer with no open call: no AI, nothing invented.
 *
 * Every step is { action, why, by, source: 'call' | 'lead', callId?, leadId?, score }. A higher score sorts first.
 * Nothing here writes or sends anything; a screen maps step.action to a one-tap button (ACTIONS) and the tap opens the
 * CRM's existing flow, where the usual gates (consent, stage rules, confirmations) still apply.
 *
 * Loaded before call-center-view.js (lazy bundle 'callcenter').
 */
(function (root) {
  'use strict';

  const DAY = 86400000;
  // A call's next step goes stale after this: by then the call is history and the lead rules speak instead.
  const CALL_STEP_MAX_AGE_MS = 30 * DAY;

  // Same list as the server's NEXT_ACTIONS (minus 'none'); a test pins the two equal.
  const ACTIONS = {
    call_back: { label: 'Call back', icon: '📞', weight: 60 },
    text_back: { label: 'Text back', icon: '💬', weight: 55 },
    schedule_inspection: { label: 'Schedule inspection', icon: '📅', weight: 70 },
    send_estimate: { label: 'Start estimate', icon: '🧾', weight: 68 },
    follow_up_estimate: { label: 'Follow up on estimate', icon: '🔁', weight: 50 },
    schedule_job: { label: 'Schedule the job', icon: '🛠', weight: 65 },
    meet_adjuster: { label: 'Set adjuster meeting', icon: '🤝', weight: 66 },
    collect_payment: { label: 'Collect payment', icon: '💵', weight: 58 },
    ask_review: { label: 'Ask for a review', icon: '⭐', weight: 30 },
    ask_referral: { label: 'Ask for a referral', icon: '🎁', weight: 25 },
    order_materials: { label: 'Order materials', icon: '📦', weight: 45 },
  };
  const ACTION_KEYS = Object.keys(ACTIONS);

  function ms(v) {
    if (v == null) return 0;
    if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
    if (typeof v.toMillis === 'function') { try { return v.toMillis(); } catch (_) { return 0; } }
    if (typeof v.seconds === 'number') return v.seconds * 1000;
    if (v instanceof Date) return v.getTime();
    const t = Date.parse(v);
    return Number.isFinite(t) ? t : 0;
  }
  function ymd(v) { const s = String(v == null ? '' : v); return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null; }
  function clip(s, n) { const t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; }
  function daysBetween(a, b) { return Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / DAY); }

  /**
   * How soon a step is due, for the nudge line: { state, text }. state is 'late' | 'today' | 'soon' | '' (no date or
   * more than 3 days out). text is short and plain ("2 days late", "Due today", "Due Fri").
   */
  function dueState(by, todayYmd) {
    const b = ymd(by), t = ymd(todayYmd);
    if (!b || !t) return { state: '', text: '' };
    const d = daysBetween(t, b);
    if (d < 0) return { state: 'late', text: (-d) + (d === -1 ? ' day late' : ' days late') };
    if (d === 0) return { state: 'today', text: 'Due today' };
    if (d <= 3) {
      const wd = new Date(b + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
      return { state: 'soon', text: 'Due ' + wd };
    }
    return { state: '', text: 'By ' + b };
  }

  /** Score: the action's weight, plus urgency and lateness. Pure arithmetic so the order is testable. */
  function scoreOf(action, by, todayYmd, urgent) {
    const w = (ACTIONS[action] || { weight: 0 }).weight;
    const due = dueState(by, todayYmd).state;
    return w + (urgent ? 40 : 0) + (due === 'late' ? 30 : due === 'today' ? 20 : due === 'soon' ? 8 : 0);
  }

  /**
   * A call's next step, or null. Open calls only: noted, not handled, not personal / spam, not a text day; recent
   * (CALL_STEP_MAX_AGE_MS); and not overtaken by a stage move on the lead after the call. lead may be null.
   */
  function fromCall(call, lead, nowMs, todayYmd) {
    const c = call || {};
    const n = c.nextStep;
    if (!n || typeof n !== 'object' || !ACTIONS[n.action]) return null;
    if (c.channel === 'text' || c.status !== 'noted' || c.handledAtMs || c.callType === 'spam' || c.callType === 'personal') return null;
    const at = ms(c.startedAtMs);
    if (Number.isFinite(nowMs) && at && at < nowMs - CALL_STEP_MAX_AGE_MS) return null;
    if (lead && at && ms(lead.stageStartedAt) > at) return null;
    const by = ymd(n.by);
    return {
      action: n.action, why: clip(n.why, 160), by: by, source: 'call', callId: c.id || null,
      leadId: c.leadId || (lead && lead.id) || null, urgent: c.urgent === true,
      score: scoreOf(n.action, by, todayYmd, c.urgent === true),
    };
  }

  /**
   * The lead's copy of its newest open call's step (server: leadContactPatch → lead.callNextStep { action, by, callId,
   * atMs }, cleared when that call is handled). For screens that have the lead but not the calls. No why text is kept
   * on a lead (a viewer can read one), so the why says only when the call was.
   */
  function fromLeadCopy(lead, nowMs, todayYmd) {
    const s = lead && lead.callNextStep;
    if (!s || typeof s !== 'object' || !ACTIONS[s.action] || lead.deleted === true) return null;
    const at = Number(s.atMs) || 0;
    if (!at || (Number.isFinite(nowMs) && at < nowMs - CALL_STEP_MAX_AGE_MS) || ms(lead.stageStartedAt) > at) return null;
    const by = ymd(s.by);
    const when = new Date(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/New_York' });
    return { action: s.action, why: 'From your call on ' + when + '.', by: by, source: 'call', callId: s.callId ? String(s.callId) : null, leadId: lead.id || null, urgent: false, score: scoreOf(s.action, by, todayYmd, false) };
  }

  /**
   * Rules over the lead, for a customer with no open call step. Each rule reads only fields the lead already has and
   * says why in plain words. Returns a step or null. (Filled in by the lead-rules step; empty list = no rule fires.)
   */
  const LEAD_RULES = [];
  function fromLead(lead, nowMs, todayYmd) {
    if (!lead || lead.deleted === true) return null;
    for (let i = 0; i < LEAD_RULES.length; i++) {
      const r = LEAD_RULES[i](lead, nowMs, todayYmd);
      if (r && ACTIONS[r.action]) {
        const by = ymd(r.by);
        return { action: r.action, why: clip(r.why, 160), by: by, source: 'lead', callId: null, leadId: lead.id || null, urgent: false, score: scoreOf(r.action, by, todayYmd, false) - 10 };
      }
    }
    return null;
  }

  /**
   * The ONE next step for a person: the best open call step among their calls (urgent, then late, then the action's
   * weight; ties go to the newer call), else the lead's copy of its call step, else the lead rules. calls: that person's calls (any order). → step or null.
   */
  function forPerson(lead, calls, nowMs, todayYmd) {
    let best = null;
    (calls || []).forEach((c) => {
      const s = fromCall(c, lead, nowMs, todayYmd);
      if (!s) return;
      if (!best || s.score > best.score || (s.score === best.score && ms(c.startedAtMs) > best._at)) best = Object.assign(s, { _at: ms(c.startedAtMs) });
    });
    if (best) { delete best._at; return best; }
    return fromLeadCopy(lead, nowMs, todayYmd) || fromLead(lead, nowMs, todayYmd);
  }

  /** The words for a step: { icon, label, why, due } with due from dueState. */
  function describe(step, todayYmd) {
    if (!step || !ACTIONS[step.action]) return null;
    const a = ACTIONS[step.action];
    return { icon: a.icon, label: a.label, why: step.why || '', due: dueState(step.by, todayYmd) };
  }

  const api = { ACTIONS, ACTION_KEYS, CALL_STEP_MAX_AGE_MS, LEAD_RULES, dueState, scoreOf, fromCall, fromLeadCopy, fromLead, forPerson, describe };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.NBDNextStep = api;
})(typeof window !== 'undefined' ? window : null);

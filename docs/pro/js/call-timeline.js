/**
 * call-timeline.js — phone calls and texts on the customer timeline
 * (2026-10-03, "the CRM knows I called").
 *
 * The Call Center files each noted call on the customer as
 * leads/{id}/activity/cube-<callId> (functions/call-center-logic.js
 * buildCallActivity) and each day of texts as leads/{id}/activity/sms-<dayId>
 * (functions/text-inbox.js). Nothing read them, so the summary Jo's phone
 * call produced never showed on the customer page. fromActivity() turns one
 * such doc into a timeline row; customer-bootstrap.module.js loadTimeline and
 * the PDF report gather call it.
 *
 * Only cube- / sms- docs, plus voice memos: the other writers to that
 * subcollection (thursday-<id>, measurement, rep notes) are already shown
 * from their own sources, and showing them here would list them twice.
 *
 * Voice memos (2026-10-04): transcribeVoiceMemo (the card-detail Voice Memo
 * button) files { type: 'voice_memo', transcript } under an auto id. Nothing
 * else shows them, so without this row a saved memo was invisible.
 *
 * A question or a change request a customer sent from a quote page
 * (2026-12-22, functions/quote-question.js): { type: 'quote_question' }. The
 * words are the customer's own and also show in the Messages tab.
 *
 * A pick on a quote with two options (2026-12-30): { type: 'quote_option_picked' }.
 *
 * The summary and promises are AI output from what a CUSTOMER said — treat
 * them as untrusted. This returns plain strings; the timeline escapes every
 * field before it reaches innerHTML.
 */
(function (root) {
  'use strict';

  function toDate(v) {
    if (!v) return null;
    if (typeof v.toDate === 'function') return v.toDate();
    if (typeof v.toMillis === 'function') return new Date(v.toMillis());
    if (typeof v.seconds === 'number') return new Date(v.seconds * 1000);
    if (typeof v === 'number') return new Date(v);
    const t = Date.parse(v);
    return isFinite(t) ? new Date(t) : null;
  }
  const str = (v, n) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n);

  /** One activity doc → { time, kind, title, desc, type } or null. */
  function fromActivity(id, a) {
    if (a && typeof a === 'object' && a.type === 'voice_memo') return fromVoiceMemo(a);
    if (a && typeof a === 'object' && a.type === 'visit' && /^visit-/.test(String(id || ''))) return fromVisit(a);
    if (a && typeof a === 'object' && a.type === 'away_handback' && /^away-/.test(String(id || ''))) return fromAwayHandBack(a);
    if (a && typeof a === 'object' && a.type === 'quote_question') return fromQuoteQuestion(a);
    // One of a quote's two options picked, by the customer or by phone (functions/two-option-pick.js).
    if (a && typeof a === 'object' && a.type === 'quote_option_picked') return { time: toDate(a.createdAt) || new Date(), kind: 'pick', icon: '\u2611\uFE0F', title: str(a.label, 140) || 'Option picked', desc: str(a.message, 300) + (a.notPicked ? ' Not picked: ' + str(a.notPicked, 140) + '.' : ''), type: 'communication' };
    // A finished job locked or unlocked, and by whom (functions/job-lock.js).
    if (a && typeof a === 'object' && a.type === 'job_lock') return { time: toDate(a.createdAt) || new Date(), kind: 'lock', icon: '🔒', title: str(a.label, 140) || 'Job lock changed', desc: '', type: 'note' };
    const m = /^(cube|sms)-/.exec(String(id || ''));
    if (!m || !a || typeof a !== 'object') return null;
    const text = m[1] === 'sms';
    const mine = (Array.isArray(a.promises) ? a.promises : [])
      .filter((p) => p && p.who === 'jo' && typeof p.text === 'string' && p.text.trim())
      .map((p) => str(p.text, 160));
    const dur = Math.round(Number(a.durationSec) || 0);
    const parts = [str(a.summary, 700)];
    if (mine.length) parts.push('You said you would: ' + mine.join('; '));
    if (a.followUpDate && /^\d{4}-\d{2}-\d{2}$/.test(String(a.followUpDate))) parts.push('Follow up ' + a.followUpDate);
    return {
      // When the call happened (startedAtMs, since 2026-10-03); older entries
      // only carry when they were filed.
      time: toDate(a.startedAtMs) || toDate(a.createdAt) || new Date(0),
      kind: text ? 'text' : 'call',
      title: (str(a.label, 120) || (text ? 'Texts' : 'Phone call')) + (!text && dur ? ' · ' + Math.floor(dur / 60) + 'm ' + String(dur % 60).padStart(2, '0') + 's' : ''),
      desc: parts.filter(Boolean).join(' — '),
      type: 'communication',
    };
  }

  // An in-person visit recording (functions/visit-capture.js buildAttachment,
  // 2026-10-13): the summary + what was promised + facts that were SAID. Plain
  // strings, like the rest (the summary is AI output from what people said).
  function fromVisit(a) {
    const dur = Math.round(Number(a.durationSec) || 0);
    // vb: "Brief this walkthrough" (= canActOnVisit; callBrief re-checks; only noted rows have visitType)
    const r = ((root && root._userClaims) || {}).role || '';
    return {
      vb: a.visitType && a.visitType !== 'personal' && (/^(admin|company_admin|manager)$/.test(r) || r !== 'viewer' && ((root && root.auth && root.auth.currentUser) || {}).uid === a.visitUid) ? [a.visitId, a.visitUid] : null,
      time: toDate(a.startedAtMs) || toDate(a.createdAt) || new Date(0),
      kind: 'visit',
      icon: '\uD83C\uDFA4',
      title: (str(a.label, 120) || 'Visit recording') + (dur ? ' \u00B7 ' + Math.floor(dur / 60) + 'm ' + String(dur % 60).padStart(2, '0') + 's' : ''),
      desc: str(a.summary, 1500),
      type: 'communication',
    };
  }

  // A voice memo is the rep's own spoken note: Notes filter, mic icon. The
  // transcript is speech-to-text, so it is untrusted text like the rest.
  function fromVoiceMemo(a) {
    const dur = Math.round(Number(a.durationSec) || 0);
    return {
      time: toDate(a.createdAt) || new Date(0),
      kind: 'memo',
      icon: '🎙',
      title: (str(a.label, 120) || 'Voice memo') + (dur ? ' · ' + Math.floor(dur / 60) + 'm ' + String(dur % 60).padStart(2, '0') + 's' : ''),
      desc: str(a.transcript, 1500),
      type: 'note',
    };
  }

  function fromQuoteQuestion(a) {
    const change = a.kind === 'change_request';
    return {
      time: toDate(a.createdAt) || new Date(),
      kind: 'question',
      icon: change ? '✏️' : '❓',
      title: str(a.label, 140) || (change ? 'Change request' : 'Question'),
      desc: str(a.message, 500),
      type: 'communication',
    };
  }

  // The away-mode hand-back one-liner (functions/away-mode.js
  // fileHandBackTimeline): what the backup did while Jo was away. The text is
  // a teammate's typed note on a customer's call: untrusted, plain strings.
  //
  // The row must stay true: "(they say it is done)" is the backup's claim and
  // only holds while the person is still on Jo's list. Once Jo clears them the
  // server stamps clearedAtMs (+ clearedByName when known,
  // functions/away-handback-settle.js) and the row reads as plain history.
  function fromAwayHandBack(a) {
    const done = a.backupSaysDone === true;
    const clearedMs = Number(a.clearedAtMs) > 0 ? Number(a.clearedAtMs) : 0;
    let tail = done ? ' (they say it is done)' : '';
    if (clearedMs) {
      const who = str(a.clearedByName, 40);
      let when = '';
      try { when = new Date(clearedMs).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/New_York' }); } catch (_) { when = ''; }
      tail = ' — handed back; cleared' + (who ? ' by ' + who : '') + (when ? ' on ' + when : '');
    }
    return {
      time: toDate(a.startedAtMs) || toDate(a.createdAt) || new Date(0),
      kind: 'away',
      icon: '↩',
      title: str(a.label, 120) || 'While you were away',
      desc: str(a.summary, 300) + tail,
      type: 'note',
    };
  }

  // Call to Close Q11 (2026-11-09): a viewer reads only these activity
  // sources (firestore.rules allowlist; no call or text summary), and only
  // through a query that names them.
  const VIEWER_SOURCES = ['rep', 'visit-capture'];
  function activityQuery(W, db, leadId, viewer) {
    const col = W.collection(db, 'leads', leadId, 'activity');
    return viewer || (W._userClaims || {}).role === 'viewer' ? W.query(col, W.where('source', 'in', VIEWER_SOURCES)) : col;
  }
  // A viewer whose claims had not loaded yet sent the whole-collection list,
  // which the rule refuses whole: ask once more for the viewer's sources.
  function activityDocs(W, db, leadId) {
    const v = (W._userClaims || {}).role === 'viewer';
    return W.getDocs(activityQuery(W, db, leadId)).catch((e) => {
      if (v || !e || e.code !== 'permission-denied') throw e;
      return W.getDocs(activityQuery(W, db, leadId, 1));
    });
  }

  const api = { fromActivity, activityQuery, activityDocs, VIEWER_SOURCES };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.NBDCallTimeline = api;
  if (root) root.nbdVisitBrief = (v, u) => root.ScriptLoader.load('js/call-brief-ui.js?v=8').then(() => root.NBDCallBrief.openVisit({ visitId: v, visitUid: u })).catch(() => root.showToast && root.showToast('Could not open the call brief. Try again in a moment.', 'error'));
})(typeof window !== 'undefined' ? window : null);

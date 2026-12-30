/**
 * conversation-logic.js: one conversation per customer, the pure half (2026-12-29).
 *
 * Texts, calls, emails, portal messages and website messages sit in five places. This turns a document from any of
 * them into one row, puts the rows in time order, and answers "who owes a reply". No DOM, no Firestore, no clock of
 * its own, nothing written anywhere: a row is built when the page is read and forgotten when it closes, so no message
 * text is copied. Everything a customer typed stays a plain string here; the two screens escape it.
 *
 *   conversation-panel.js   the customer page's Conversation section
 *   conversation-inbox.js   the dashboard's list of customers whose last message is from them
 *
 * A row: { id, kind, dir, ms, title, text, status, jump, tap, missed, urgent, dayOnly }
 *   kind   text | call | email | portal | site | request | callback
 *   dir    in (from the customer) | out (from the company)
 *   tap    a rep pressed Call / Text / Email in the CRM. It says a call or text was STARTED, nothing more
 *   jump   where the original lives on the customer page (an element id, or a call card's id); '' = this row is all there is
 *
 * No AI: "urgent" is a word list (urgentWords).
 */
(function (root) {
  'use strict';

  const MIN = 60000, DAY = 86400000;
  const KIND = { text: 'Text', call: 'Call', email: 'Email', portal: 'Project page', site: 'Website message', request: 'New request', callback: 'Call back asked' };
  const SAME_MS = 15 * MIN;          // the same words, or a tap and the call it started, this close together are one thing
  const URGENT_DAYS = 7;             // "today" in a three month old message is not urgent
  const MAX_TEXT = 4000;

  function toMs(v) {
    if (!v) return 0;
    if (typeof v === 'number') return v > 0 && isFinite(v) ? v : 0;
    if (typeof v.toMillis === 'function') return v.toMillis() || 0;
    if (typeof v.toDate === 'function') { const d = v.toDate(); return d ? d.getTime() || 0 : 0; }
    if (typeof v.seconds === 'number') return v.seconds * 1000 + Math.floor((v.nanoseconds || 0) / 1e6);
    const t = v instanceof Date ? v.getTime() : Date.parse(v);
    return isFinite(t) ? t : 0;
  }
  function str(v) { return v == null ? '' : String(v); }
  function body(v) { const s = str(v).trim(); return s.length > MAX_TEXT ? s.slice(0, MAX_TEXT) + '…' : s; }
  function mins(sec) { const s = Math.round(Number(sec) || 0); return s > 0 ? Math.floor(s / 60) + 'm ' + String(s % 60).padStart(2, '0') + 's' : ''; }

  // ── one document → one row (or null) ────────────────────────────────────
  /** sms_log: texts through the company's text line. status 'received' = from the customer. */
  function fromSmsLog(id, d) {
    const inbound = d.status === 'received';
    const failed = d.refused === true || /fail|undeliver/i.test(str(d.status));
    return { id: 'sms:' + id, kind: 'text', dir: inbound ? 'in' : 'out', ms: toMs(d.date) || toMs(d.sentAt), title: '', text: body(d.body || d.message),
      status: d.refused === true ? 'Not sent, no texting consent' : (failed ? 'Not delivered' : ''), unsent: failed, jump: 'commsPanelTitle' };
  }
  /** leads/{id}/notes: a customer's text to the company line. No other screen shows it, so there is nothing to open. */
  function fromLeadNote(id, d) {
    if (!d || d.type !== 'sms' || d.direction !== 'incoming') return null;
    return { id: 'note:' + id, kind: 'text', dir: 'in', ms: toMs(d.createdAt), title: '', text: body(d.body), status: d.possibleStop ? 'May be asking you to stop texting' : '', jump: '' };
  }
  /** phone_texts: texts on the owner's own phone. */
  function fromPhoneText(id, d) {
    return { id: 'phone-text:' + id, kind: 'text', dir: d.direction === 'outbound' ? 'out' : 'in', ms: toMs(d.sentAtMs), title: d.group ? 'Group text' : '',
      text: body(d.body) || (d.kind === 'mms' ? 'Picture' : ''), status: '', jump: 'callsTab' };
  }
  /** email_log holds the subject, never the email's words. */
  function fromEmail(id, d) {
    const failed = /fail|bounce|reject/i.test(str(d.status));
    return { id: 'email:' + id, kind: 'email', dir: 'out', ms: toMs(d.date) || toMs(d.sentAt), title: '', text: body(d.subject) || 'Email', status: failed ? 'Not delivered' : '', unsent: failed, jump: 'commsPanelTitle' };
  }
  function fromPortal(id, d) {
    return { id: 'portal:' + id, kind: 'portal', dir: d.source === 'rep' ? 'out' : 'in', ms: toMs(d.createdAt), title: str(d.label).slice(0, 140), text: body(d.text), status: '', jump: 'messagesTab' };
  }
  /** A row of customer-calls.js: _kind 'phone' (recorded on the phone) or 'thursday' (the phone assistant took it). */
  function fromCall(c) {
    if (!c || c.callType === 'personal' || c.callType === 'spam') return null;
    const phone = c._kind === 'phone';
    const inbound = phone ? c.direction !== 'outbound' : true;
    const assistant = !phone || c.source === 'thursday';
    const missed = phone && !assistant && inbound && c.status === 'short';
    const text = phone ? c.summary : (c.issue || c.callNotes || (c.call && c.call.summary));
    return { id: 'call:' + (c._kind || '') + ':' + c._id, kind: 'call', dir: inbound ? 'in' : 'out', ms: phone ? toMs(c.startedAtMs) : (toMs(c.startedAt) || toMs(c.createdAt)),
      title: missed ? 'Missed call' : (assistant ? 'The phone assistant took it' : (inbound ? 'They called' : 'You called')), text: body(text), status: mins(c.durationSec), urgent: c.urgent === true,
      // The assistant takes a message: somebody still has to call back. A call a person answered is its own answer.
      missed: missed || assistant, jump: 'call:' + (phone ? 'phone:' + c._id : (c.callId || str(c._id).replace(/^bland_calls__/, ''))) };
  }
  /** communications: the Call / Text / Email buttons. 'note' rows are the CRM's own log lines, not a contact. */
  function fromTap(id, d) {
    const kind = d.type === 'sms' ? 'text' : (d.type === 'email' ? 'email' : (d.type === 'call' || !d.type ? 'call' : ''));
    if (!kind) return null;
    const inbound = d.direction === 'inbound';
    const words = { text: 'Text started from here', email: 'Email started from here', call: 'Call started from here' };
    return { id: 'tap:' + id, kind: kind, dir: inbound ? 'in' : 'out', ms: toMs(d.timestamp), title: inbound ? '' : words[kind], text: inbound ? body(d.content) : '', status: '', tap: !inbound, jump: 'timelineList' };
  }

  // ── the lead itself: website messages, new requests, call back asks ──────
  // lead-bridge.js keeps a website message on the card as: Message from them: “…”. The quote marks are what tells the
  // customer's words from anything a rep typed under them.
  const SAID = /Message from them: “([\s\S]*?)”(?=\n|$)/;
  const REPEAT = /(?:^|\n\n)Repeat ([^\n]{1,80}?) request \((\d{4}-\d{2}-\d{2})\):/g;
  function said(block) { const m = SAID.exec(str(block)); return m ? body(m[1]) : ''; }
  /** Noon on a calendar day, here: a day with no time sorts inside its own day. */
  function dayMs(ymd) { const p = ymd.split('-').map(Number); return new Date(p[0], p[1] - 1, p[2], 12).getTime(); }
  function isBox(lead) { return /^message-box:/.test(str(lead && lead.sourcePage)); }

  function leadRows(lead) {
    const l = lead || {}, out = [], notes = str(l.notes);
    const marks = []; let m;
    REPEAT.lastIndex = 0;
    while ((m = REPEAT.exec(notes))) marks.push({ label: m[1], ymd: m[2], from: m.index, to: notes.length });
    marks.forEach((x, i) => { if (marks[i + 1]) x.to = marks[i + 1].from; });
    const row = (id, label, text, ms, dayOnly) => ({ id: id, kind: text ? 'site' : 'request', dir: 'in', ms: ms, title: text ? '' : label, text: text, status: '', dayOnly: dayOnly, jump: 'overviewTab' });
    if (l.publicLeadId && toMs(l.createdAt)) {
      out.push(row('lead:first', str(l.source).slice(0, 80), isBox(l) ? said(marks.length ? notes.slice(0, marks[0].from) : notes) : '', toMs(l.createdAt), false));
    }
    const last = toMs(l.lastExternalRequestAt);
    marks.forEach((x, i) => {
      // Only the newest repeat has a time of its own (lastExternalRequestAt); the others keep the day.
      const exact = i === marks.length - 1 && last && new Date(last).toISOString().slice(0, 10) === x.ymd;
      out.push(row('lead:repeat:' + i, x.label.slice(0, 80), said(notes.slice(x.from, x.to)), exact ? last : dayMs(x.ymd), !exact));
    });
    if (toMs(l.lastCallbackAt)) out.push({ id: 'lead:callback', kind: 'callback', dir: 'in', ms: toMs(l.lastCallbackAt), title: 'From their project page', text: '', status: '', jump: 'timelineList' });
    return out;
  }

  // ── one list ─────────────────────────────────────────────────────────────
  function squash(s) { return str(s).toLowerCase().replace(/[^a-z0-9]+/g, ''); }
  /** Oldest first. The same text kept in two places is one row; a tap gives way to the call or text it started. */
  function merge(rows) {
    const seen = {}, all = (rows || []).filter((r) => r && r.ms > 0 && !seen[r.id] && (seen[r.id] = 1)).sort((a, b) => a.ms - b.ms || (a.id < b.id ? -1 : 1));
    const keep = [];
    all.forEach((r) => {
      if (r.kind === 'text' && !r.tap && squash(r.text)) {
        for (let i = keep.length - 1; i >= 0 && r.ms - keep[i].ms <= SAME_MS; i--) {
          const k = keep[i];
          if (k.kind === 'text' && !k.tap && k.dir === r.dir && k.id.split(':')[0] !== r.id.split(':')[0] && squash(k.text) === squash(r.text)) return;
        }
      }
      keep.push(r);
    });
    return keep.filter((r) => !(r.tap && keep.some((k) => !k.tap && k.kind === r.kind && k.dir === 'out' && !k.unsent && Math.abs(k.ms - r.ms) <= SAME_MS)));
  }
  /**
   * Which rows can be shown while some sources still have older pages. sources: [{ oldestMs, more }]. A row older than
   * the oldest thing read from a source that has more would sit above a gap, so it waits for the next page.
   */
  function shown(rows, sources) {
    const floor = (sources || []).reduce((f, s) => (s.more ? Math.max(f, s.oldestMs || 0) : f), 0);
    return { rows: rows.filter((r) => r.ms >= floor), more: floor > 0 };
  }

  // ── who owes a reply ─────────────────────────────────────────────────────
  /** The customer's newest message by the lead's own stamps: { ms, via }. via: sms | portal | request | site | callback | call. */
  function lastInbound(lead) {
    const l = lead || {}, c = [
      [toMs(l.lastInboundAt), l.lastInboundVia === 'portal' ? 'portal' : 'sms'], [toMs(l.lastHomeownerMessageAt), 'portal'],
      [toMs(l.lastCallbackAt), 'callback'], [toMs(l.lastExternalRequestAt), 'request'], [toMs(l.thursdayLastCallAt), 'call'],
      // A first request of any other kind is a new lead, and those have their own timer (lead-wait.js).
      [isBox(l) && l.publicLeadId ? toMs(l.createdAt) : 0, 'site']
    ];
    return c.reduce((best, x) => (x[0] > best.ms ? { ms: x[0], via: x[1] } : best), { ms: 0, via: '' });
  }
  /** The company's newest touch by the lead's own stamps. The Follow-up board counts the same four. */
  function lastAnswer(lead) {
    const l = lead || {};
    return Math.max(toMs(l.lastRepMessageAt), toMs(l.lastContactedAt), toMs(l.lastEstimateNudgeAt), toMs(l.lastOutboundAt));
  }
  /** { who: 'us' | 'them' | 'nobody', sinceMs }. A call somebody answered counts as an answer; a text that never left does not. */
  function owes(rows, lead) {
    let inMs = lastInbound(lead).ms, outMs = lastAnswer(lead), wrote = 0;
    (rows || []).forEach((r) => {
      if (r.id === 'lead:first' && r.kind === 'request') return;
      const talked = r.kind === 'call' && !r.missed && !r.tap;
      if (r.dir === 'in' && !talked) inMs = Math.max(inMs, r.ms);
      if ((r.dir === 'out' && !r.unsent) || talked) { outMs = Math.max(outMs, r.ms); if (!talked && r.kind !== 'call') wrote = Math.max(wrote, r.ms); }
    });
    if (inMs > outMs) return { who: 'us', sinceMs: inMs };
    if (wrote && wrote >= outMs - SAME_MS) return { who: 'them', sinceMs: wrote };
    return { who: 'nobody', sinceMs: 0 };
  }

  // ── urgent: plain words, no AI ───────────────────────────────────────────
  const URGENT = /\b(leak(?:s|ing|ed|y)?|water|drip(?:s|ping)?|flood(?:s|ing|ed)?|pouring|emergency|urgent(?:ly)?|asap|today|tonight|right now|immediately|tarp|cav(?:ed|ing) in|collaps(?:e|ed|ing)|hole)\b/gi;
  const NOT_URGENT = /\b(?:no|not|isn'?t|aren'?t|wasn'?t|without|never|stopped|no longer|ice and|ice &)\s+(?:\w+\s+)?$/i;
  /** The urgent words in a message, once each, in order: the screen shows them, so it is plain why a row is on top. */
  function urgentWords(text) {
    const s = str(text).replace(/[’‘]/g, "'"), out = []; let m;
    URGENT.lastIndex = 0;
    while ((m = URGENT.exec(s))) {
      const w = m[1].toLowerCase();
      if (!NOT_URGENT.test(s.slice(Math.max(0, m.index - 24), m.index)) && out.indexOf(w) < 0) out.push(w);
    }
    return out;
  }

  // ── the inbox ────────────────────────────────────────────────────────────
  function nameOf(l) {
    return (str(l.firstName) + ' ' + str(l.lastName)).trim() || str(l.name || l.customerName).trim() || str(l.address).split(',')[0] || 'Customer';
  }
  /** phone_texts rows (newest first) → { leadId: { in, out, text } }. */
  function textsByLead(texts) {
    const by = {};
    (texts || []).forEach((t) => {
      if (!t || !t.leadId) return;
      const b = by[t.leadId] = by[t.leadId] || { in: 0, out: 0, text: '' }, ms = toMs(t.sentAtMs);
      if (t.direction === 'outbound') b.out = Math.max(b.out, ms);
      else if (ms > b.in) { b.in = ms; b.text = body(t.body); }
    });
    return by;
  }
  /** Customers whose last message is from them, newest first: [{ leadId, name, ms, via, text, stage }]. text only where it is already known. */
  function inbox(leads, texts, nowMs) {
    const by = textsByLead(texts), out = [];
    (leads || []).forEach((l) => {
      if (!l || !l.id || l.deleted === true || l.archived || l._test || l.e2eTestData || l.isSample) return;
      const t = by[l.id] || { in: 0, out: 0, text: '' };
      let last = lastInbound(l), text = null;
      if (t.in > last.ms) { last = { ms: t.in, via: 'phone' }; text = t.text; }
      if (!last.ms || last.ms > nowMs + MIN || last.ms <= Math.max(lastAnswer(l), t.out)) return;
      // Lost, and nothing from them since: that is closed, not waiting.
      if (/^(lost|closed[ _-]lost)$/i.test(str(l.stage).trim()) && last.ms <= toMs(l.stageStartedAt)) return;
      if (last.via === 'callback') text = 'Asked for a call back from their project page.';
      if (last.via === 'site' || last.via === 'request') { const r = leadRows(l).filter((x) => x.kind !== 'callback').sort((a, b) => b.ms - a.ms)[0]; text = r ? (r.text || 'New request: ' + r.title) : 'New request'; }
      out.push({ leadId: String(l.id), name: nameOf(l), ms: last.ms, via: last.via, text: text, stage: str(l.stage), dnc: l.doNotContact === true || l.dnc === true, hasPhone: !!str(l.phone).replace(/\D/g, '') });
    });
    return out.sort((a, b) => b.ms - a.ms);
  }
  /** Urgent first, then newest. Adds `words` to each row. */
  function rank(rows, nowMs) {
    return (rows || []).map((r) => Object.assign({}, r, { words: nowMs - r.ms <= URGENT_DAYS * DAY ? urgentWords(r.text) : [] }))
      .sort((a, b) => (b.words.length ? 1 : 0) - (a.words.length ? 1 : 0) || b.ms - a.ms);
  }
  function ago(ms, nowMs) {
    const m = Math.max(0, Math.round((nowMs - ms) / MIN));
    if (m < 60) return m < 2 ? 'just now' : m + ' min ago';
    if (m < 48 * 60) return Math.round(m / 60) + ' h ago';
    return Math.round(m / 1440) + ' days ago';
  }
  function esc(s) { return str(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

  const api = { KIND, toMs, fromSmsLog, fromLeadNote, fromPhoneText, fromEmail, fromPortal, fromCall, fromTap, leadRows, merge, shown, lastInbound, lastAnswer, owes, urgentWords, inbox, rank, ago, esc };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.NBDConversationLogic = api;
})(typeof window !== 'undefined' ? window : null);

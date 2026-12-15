/**
 * job-close-prompts.js — paid in full → ask to close; closed → ask about the
 * open reminders (CRM-006, 2026-12-14).
 *
 * Jo's sweep: Hilyer (NBD-0337), Petko (NBD-0254), Downey (NBD-0356) and
 * Pate (NBD-0267) were paid in full and still sat in Final Payment; closed
 * jobs kept open reminders (Veronica 2, McGlynn 5).
 *
 *   afterPayment(leadId, before)  once a payment is recorded on the customer
 *     page and the Invoices panel repainted: if the panel now reads paid in
 *     full (and did not before), and the job is not closed, ASK to close it.
 *     Nothing closes on its own; "Not now" leaves it where it is.
 *   afterClose(leadId)  once the record moves into Closed: if the job still
 *     has open reminders, ASK to close them or keep them open.
 *
 * The panel state comes from customer-tasks-ui.js loadInvoices
 * (window._nbdInvoicePanel). Writes happen only on a yes: the stage through
 * window.progressStage (the same gate, confirm and Undo as the Next stage
 * button), reminders as done:true on leads/{id}/tasks. Nothing is sent to
 * anyone.
 */
(function (root) {
  'use strict';

  const CLOSED = { closed: 1, complete: 1, won: 1, closed_won: 1, 'closed-won': 1 };

  /** PURE: is this stage the job's Closed stage? */
  function isClosedStage(stage) {
    const k = String(stage || '').trim().toLowerCase().replace(/\s+/g, '_');
    return !!CLOSED[k];
  }

  /**
   * PURE: the panel facts → paid in full? rows = [{ owedCents, countable }].
   * At least one countable invoice (sent, part paid or paid; outside invoices
   * too) and nothing owed on any of them.
   */
  function paidInFull(rows) {
    const c = (Array.isArray(rows) ? rows : []).filter((r) => r && r.countable);
    return c.length > 0 && c.every((r) => !(Number(r.owedCents) > 0));
  }

  /** PURE: should a payment that just landed ask to close the job? */
  function shouldAskToClose(before, after, stage) {
    if (!after || after.paidInFull !== true) return false;
    if (before && before.paidInFull === true) return false;
    return !isClosedStage(stage);
  }

  /** PURE: the open reminders among a lead's task docs ({ id, done, type, deleted }). */
  function openReminders(tasks) {
    return (Array.isArray(tasks) ? tasks : []).filter((t) => t && t.done !== true && t.type !== 'event' && t.deleted !== true);
  }

  function ask(msg) {
    const f = root.nbdConfirm || ((m) => Promise.resolve(root.confirm ? root.confirm(m) : false));
    return Promise.resolve(f(msg)).then((x) => x === true);
  }

  async function afterPayment(leadId, before) {
    const after = root._nbdInvoicePanel;
    if (!after || after.leadId !== leadId) return false;
    const lead = root._currentLead || {};
    const stage = root._currentStage || lead.stage;
    if (!shouldAskToClose(before, after, stage)) return false;
    const yes = await ask('Every invoice on this job is paid in full.\n\nClose the job now? (Not now leaves it in ' + ((root.stageLabel && root.stageLabel(stage)) || stage || 'its stage') + '.)');
    if (!yes || typeof root.progressStage !== 'function') return false;
    const moved = await root.progressStage('closed');
    return moved === true;
  }

  async function afterClose(leadId) {
    const w = root;
    if (!leadId || !(w.db && w.getDocs && w.collection && w.query && w.where && w.updateDoc && w.doc)) return 0;
    let docs = [];
    try {
      const s = await w.getDocs(w.query(w.collection(w.db, 'leads', String(leadId), 'tasks'), w.where('done', '==', false)));
      docs = s.docs.filter((d) => openReminders([Object.assign({ id: d.id }, d.data() || {})]).length);
    } catch (_) { return 0; }
    if (!docs.length) return 0;
    const n = docs.length;
    const yes = await ask('This job is closed and still has ' + n + ' open reminder' + (n === 1 ? '' : 's') + '.\n\nClose ' + (n === 1 ? 'it' : 'all ' + n) + ' too? (Cancel keeps them open.)');
    if (!yes) return 0;
    let done = 0;
    for (const d of docs) {
      try {
        await w.updateDoc(w.doc(w.db, 'leads', String(leadId), 'tasks', d.id), { done: true, completedAt: w.serverTimestamp ? w.serverTimestamp() : new Date().toISOString() });
        done++;
      } catch (_) { /* the rest still close */ }
    }
    if (typeof w.showToast === 'function') w.showToast(done + ' reminder' + (done === 1 ? '' : 's') + ' closed', 'success');
    return done;
  }

  const api = { isClosedStage, paidInFull, shouldAskToClose, openReminders, afterPayment, afterClose };
  if (root && root.document) root.NBDJobClosePrompts = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);

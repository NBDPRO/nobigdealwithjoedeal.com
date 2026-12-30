/**
 * job-lock.js — the "Locked" chip and its one-tap Unlock on the customer page
 * (2026-12-29, functions/job-lock.js, flag jobLock).
 *
 * customer-jobs.js fetches this file only when one of the customer's jobs has
 * ever been locked, so with the switch off nothing here is loaded and the page
 * is as it was. The server does the locking and checks who may unlock; this
 * only shows where a job stands and sends the tap. Refused edits elsewhere are
 * put in plain words by role-gate.js (JOB_LOCKED).
 */
(function (root) {
  'use strict';

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const msOf = (t) => (t && typeof t.toMillis === 'function') ? t.toMillis() : (t && t.seconds ? t.seconds * 1000 : (typeof t === 'number' ? t : 0));
  function day(t) {
    const ms = msOf(t);
    return ms ? new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '';
  }

  const HELP = 'A job locks by itself when it becomes closed and paid. Jobs that were already finished when locking was turned on are not locked. '
    + 'Payments, refunds, voiding, texts, reminders, notes, tasks, costs, receipts and warranty claims all keep working. '
    + 'An owner or manager can unlock a job, or lock it again; the timeline shows who did it and when.';

  /** PURE: where a job's lock stands. null = never locked: show nothing. */
  function view(job) {
    const j = job || {};
    if (j.recordLock) {
      return { key: 'locked', chip: 'Locked', button: 'Unlock', locked: false,
        text: 'Closed and paid. Its photos, reports, checklist, estimate, invoices and papers can\'t be changed or deleted. New photos can still be added.' };
    }
    if (j.recordLockWaiting === true) {
      return { key: 'waiting', chip: 'Not locked yet', button: 'Lock now', locked: true,
        text: 'Closed and paid, but a balance, supplement or change order is still open. It locks when that is paid.' };
    }
    if (j.recordUnlock) {
      const u = j.recordUnlock;
      return { key: 'unlocked', chip: 'Unlocked', button: 'Lock again', locked: true,
        text: 'Unlocked' + (u.byName ? ' by ' + u.byName : '') + (day(u.at) ? ' on ' + day(u.at) : '') + '. Its record can be changed.' };
    }
    return null;
  }

  /** PURE: is the button worth showing? The server decides for real (job-lock-logic mayChangeLock). */
  function mayChange(claims, uid, lead) {
    const c = claims || {}, role = c.role || '';
    if (role === 'company_admin' || role === 'manager' || role === 'admin') return true;
    return !role && !!uid && !!lead && (lead.companyId || lead.userId) === uid;
  }

  function html(job, can) {
    const v = view(job);
    if (!v) return '';
    return '<div class="jlk jlk-' + v.key + '" data-jlk-job="' + esc(job.id) + '">'
      + '<div class="jlk-line"><span class="jlk-chip">' + esc(v.chip) + '</span>'
      + (can ? '<button type="button" class="jlk-btn" data-jlk-set="' + (v.locked ? 'lock' : 'unlock') + '">' + esc(v.button) + '</button>' : '')
      + '</div><div class="jlk-text">' + esc(v.text) + (can || v.key !== 'locked' ? '' : ' An owner or manager can unlock it.') + '</div>'
      + '<details class="jlk-help"><summary>How locking works</summary>' + esc(HELP) + '</details></div>';
  }

  const api = { view, mayChange, html, HELP };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (!root || !root.document) return;

  const doc = root.document;
  function toast(m, kind) { if (typeof root.showToast === 'function') root.showToast(m, kind || 'info'); }

  let _ctx = null;   // { lead, repaint } from the last paint
  /** Under each job in the Jobs panel, and beside the stage at the top for the job the page shows. */
  function paint(panel, lead, jobs, repaint) {
    _ctx = { lead: lead, repaint: repaint };
    if (root.ScriptLoader) root.ScriptLoader.load('css/job-lock.css?v=1');
    const can = mayChange(root._userClaims, root._user && root._user.uid, lead);
    (jobs || []).forEach((j) => {
      const h = html(j, can);
      const row = h && panel && Array.prototype.filter.call(panel.querySelectorAll('[data-cj-job]'), (r) => r.getAttribute('data-cj-job') === j.id)[0];
      if (row) row.insertAdjacentHTML('afterend', h);
    });
    const shownId = root._focusJobId || lead.activeJobId;
    const shown = (jobs || []).filter((j) => j.id === shownId)[0];
    const badge = doc.getElementById('customerStage');
    let chip = doc.getElementById('jobLockChip');
    const v = shown && view(shown);
    if (!badge || !v || v.key !== 'locked') { if (chip) chip.remove(); return; }
    if (!chip) {
      chip = doc.createElement('span');
      chip.id = 'jobLockChip';
      chip.className = 'jlk-chip jlk-chip-top';
      badge.insertAdjacentElement('afterend', chip);
    }
    chip.textContent = v.chip;
    chip.title = v.text;
  }

  async function call(data) {
    if (!root._functions || !root._httpsCallable) {
      const mod = await import('/assets/vendor/firebase/10.12.2/firebase-functions.js');
      root._functions = root._functions || mod.getFunctions();
      root._httpsCallable = root._httpsCallable || mod.httpsCallable;
    }
    const res = await root._httpsCallable(root._functions, 'setJobLock')(data);
    return (res && res.data) || {};
  }

  doc.addEventListener('click', async (e) => {
    const btn = e.target && e.target.closest && e.target.closest('[data-jlk-set]');
    if (!btn || !_ctx) return;
    const jobId = btn.closest('[data-jlk-job]').getAttribute('data-jlk-job');
    const locked = btn.getAttribute('data-jlk-set') === 'lock';
    const ctx = _ctx;
    btn.disabled = true;
    btn.textContent = locked ? 'Locking…' : 'Unlocking…';
    try {
      const out = await call({ leadId: ctx.lead.id, jobId: jobId, locked: locked });
      if (out.ok !== true) throw new Error('Try again.');
      toast(locked ? 'Job locked' : 'Job unlocked. Its record can be changed now.', 'success');
      const jobs = await root.NBDJobs.loadLead(ctx.lead.id);
      const others = (ctx.lead.lockedJobs || []).filter((id) => id !== jobId);
      ctx.lead.lockedJobs = locked ? others.concat(jobId) : others;
      ctx.repaint(ctx.lead, jobs);
    } catch (err) {
      btn.disabled = false;
      btn.textContent = locked ? 'Lock again' : 'Unlock';
      toast((err && err.message) || 'That did not go through. Try again.', 'error');
    }
  });

  root.NBDJobLock = Object.assign({ paint }, api);
})(typeof window !== 'undefined' ? window : null);

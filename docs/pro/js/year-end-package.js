/**
 * year-end-package.js: Money -> Year-end package for your CPA (flag cpaYearEndPackage, J-086, 2026-12-27).
 *
 * Pick a year, press one button, look at the totals and at what is still missing, download one spreadsheet.
 * The file is built by functions/year-end-package.js, for the company's owner only. Nothing is saved or sent:
 * it goes from the server to this screen, and to this device when the owner presses Download.
 *
 * Loaded by money-dashboard.js on the first press. Exposes window.NBDYearEndPackage { open }.
 */
(function () {
  'use strict';
  if (window.NBDYearEndPackage) return;

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = (c) => (c / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
  const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many || one + 's');
  let S = null;

  // October on, the year being closed is this one. Before that it is last year.
  function defaultYear(now) { return now.getMonth() >= 9 ? now.getFullYear() : now.getFullYear() - 1; }

  function pickHtml() {
    const now = new Date(), years = [now.getFullYear(), now.getFullYear() - 1, now.getFullYear() - 2];
    return '<p class="yp-lead">One spreadsheet for your CPA: money in, costs by tax line, job profit, what each sub was paid, Stripe fees and what is still missing.</p>' +
      '<label class="ui-label-caps" for="ypYear">Year</label><select id="ypYear" class="ui-input-lg"' + (S.busy ? ' disabled' : '') + '>' + years.map((y) => '<option value="' + y + '"' + (y === S.year ? ' selected' : '') + '>' + y + '</option>').join('') + '</select>' +
      '<p class="yp-sub">Nothing is sent to anyone. You download the file and decide who gets it.</p>' +
      '<div class="yp-msg" role="alert">' + esc(S.msg) + '</div>' +
      '<div class="yp-foot"><button type="button" class="btn btn-orange" data-yp="make"' + (S.busy ? ' disabled' : '') + '>' + (S.busy ? 'Adding it all up…' : 'Make the file') + '</button></div>';
  }
  function doneHtml() {
    const d = S.done.summary, stat = (label, cents) => '<div class="yp-stat"><span>' + label + '</span><b>' + (cents == null ? 'Could not be read' : esc(money(cents))) + '</b></div>';
    const gaps = d.gaps || [], n = gaps.length;
    return '<p class="yp-lead"><b>' + d.year + ':</b> ' + plural(d.costs, 'cost') + ', ' + plural(d.jobs, 'job') + ' and ' + plural(d.subs, 'sub') + ' in the file.</p>' +
      (d.unread.length ? '<p class="yp-warn" role="alert">Could not be read just now: ' + esc(d.unread.join(', ')) + '. The file says so. Make it again to try once more.</p>' : '') +
      (d.open ? '<p class="yp-warn">' + d.year + " isn't over yet. Make the file again after December 31.</p>" : '') +
      '<div class="yp-stats">' + stat('Collected', d.collectedCents) + stat('Costs logged', d.costCents) + stat('Collected less costs', d.netCents) + stat('Stripe fees, not in costs', d.stripeFeeCents) + '</div>' +
      '<h4 class="yp-h">' + (n ? 'Still missing' : 'Nothing is missing that NBD Pro can see') + '</h4>' +
      (n ? '<ul class="yp-list">' + gaps.map((g) => '<li><div class="yp-top"><b>' + esc(g.what) + '</b>' + (g.cents == null ? '' : '<span class="yp-amt">' + esc(money(g.cents)) + '</span>') + '</div><div class="yp-sub">' + esc(g.why) + '</div></li>').join('') + '</ul>' : '') +
      '<p class="yp-sub">NBD Pro can\'t see your bank, so it can\'t tell which costs were never loaded. The tax lines are suggestions for your CPA to confirm.</p>' +
      '<div class="yp-msg" role="status">' + esc(S.msg) + '</div>' +
      '<div class="yp-foot"><button type="button" class="btn btn-ghost" data-yp="again">Pick another year</button><button type="button" class="btn btn-orange" data-yp="save">Download spreadsheet</button></div>';
  }
  function draw() { const el = document.getElementById('ypBody'); if (el && S) el.innerHTML = S.done ? doneHtml() : pickHtml(); }

  async function make() {
    if (S.busy) return;
    const st = S;
    st.busy = true; st.msg = ''; draw();
    try { st.done = (await window._httpsCallable(window._functions, 'yearEndPackage')({ year: st.year })).data; }
    catch (e) { st.msg = e && e.message && !/^internal$/i.test(e.message) ? e.message : 'That did not go through. Try again in a minute.'; }
    st.busy = false;
    if (S === st) draw();
  }
  function save() {
    const bin = atob(S.done.base64), bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })), a = document.createElement('a');
    a.href = url; a.download = S.done.filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    S.msg = 'Downloaded. It holds customer names and what each sub was paid, so keep it private.';
    draw();
  }

  function open() {
    if (!window._user || document.getElementById('ypOverlay')) return;
    S = { year: defaultYear(new Date()), msg: '', busy: false, done: null };
    const ov = document.createElement('div');
    ov.id = 'ypOverlay'; ov.className = 'modal-bg';
    ov.innerHTML = '<div class="modal yp-modal"><button type="button" class="modal-close" data-yp="close" title="Close" aria-label="Close">✕</button><h3 class="yp-title">Year-end package</h3><div id="ypBody"></div></div>';
    document.body.appendChild(ov);
    ov.addEventListener('click', (ev) => {
      const t = ev.target.closest && ev.target.closest('[data-yp]');
      if (!t || !S) return;
      if (t.dataset.yp === 'close') close();
      else if (t.dataset.yp === 'make') make();
      else if (t.dataset.yp === 'save') save();
      else if (t.dataset.yp === 'again') { S.done = null; S.msg = ''; draw(); }
    });
    ov.addEventListener('change', (ev) => { if (S && ev.target.id === 'ypYear') S.year = Number(ev.target.value); });
    draw();
    if (window.nbdModal) window.nbdModal.open(ov, { onClose: teardown }); else ov.classList.add('open');
  }
  function teardown() { const ov = document.getElementById('ypOverlay'); if (ov) ov.remove(); S = null; }
  function close() { const ov = document.getElementById('ypOverlay'); if (ov && window.nbdModal) window.nbdModal.close(ov); teardown(); }

  window.NBDYearEndPackage = { open: open, defaultYear: defaultYear };
})();

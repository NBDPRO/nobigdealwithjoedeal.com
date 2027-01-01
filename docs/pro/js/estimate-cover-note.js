/**
 * estimate-cover-note.js: "Write a cover note" in the estimate builder (switch estimateCoverNote, off; 2026-12-29).
 *
 * A short note to the homeowner for the top of the estimate, drafted from what the estimate already prints: the
 * job, the package names and the work lines. No price or cost goes with the ask, and the server
 * (functions/estimate-cover-note.js) refuses a note with a price, a percent, warranty or insurance words, a date, or
 * a number that is not on the estimate. The person reads it, changes it and taps "Use this note"; only then does it
 * print. The builder (estimate-v2-ui.js) keeps the approved note, saves it with the estimate and prints it.
 *
 * Loaded by the builder with the switch on, or for an estimate that already has a note.
 * paint(box, host): host = { on, facts(), mode, note, stale, sent, session, set(textOrNull) }.
 */
(function () {
  'use strict';
  const W = window;
  if (W.NBDEstimateCoverNote) return;
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const PLAIN = {
    off: 'AI is off or used up for today, so this is the plain note. Change it as you like.',
    model: 'The AI did not answer, so this is the plain note. Change it as you like.',
    checked: 'What the AI wrote was not right for an estimate, so this is the plain note. Change it as you like.',
  };
  let S = { session: null, draft: null, busy: '', msg: '' };   // draft: the words in the box, null = no box
  let box = null, host = null, shown = '';

  async function call(data) {
    if (!W._functions || !W._httpsCallable) {
      const mod = await import('/assets/vendor/firebase/10.12.2/firebase-functions.js');
      W._functions = mod.getFunctions();
      W._httpsCallable = mod.httpsCallable;
    }
    const r = await W._httpsCallable(W._functions, 'estimateCoverNote')(Object.assign({ facts: host.facts(), mode: host.mode }, data));
    return (r && r.data) || {};
  }

  const btn = (act, label) => '<button type="button" class="v2-custom-add" data-cn="' + act + '"' + (S.busy ? ' disabled' : '') + '>' + label + '</button>';
  function html() {
    const n = host.note, out = ['<div class="v2-rd-title">Cover note</div>'];
    if (host.sent) return n ? out.concat('<p class="v2-cn-text">' + esc(n) + '</p><div class="v2-rd-note">This note went out with the estimate, so it can’t be changed. Use Save as copy to write a new one.</div>').join('') : '';
    if (S.draft !== null) {
      out.push('<label for="v2cnText">Read it and change anything. It prints at the top of the estimate only after you tap Use this note.</label><textarea id="v2cnText" class="v2-cn-box" rows="6" maxlength="900"></textarea>',
        '<div class="v2-cn-acts">' + btn('use', 'Use this note') + (host.on ? btn('write', 'Write it again') : '') + btn('cancel', 'Cancel') + '</div>');
    } else if (n) {
      out.push('<p class="v2-cn-text">' + esc(n) + '</p><div class="v2-rd-note">' + (host.stale ? 'The estimate changed after you approved this note, so it is off the estimate. Open it, read it again and tap Use this note.' : 'On the estimate. Save the estimate to keep it.') + '</div>',
        '<div class="v2-cn-acts">' + btn('edit', host.stale ? 'Read it again' : 'Change it') + btn('off', 'Take it off') + '</div>');
    } else if (host.on) out.push(btn('write', 'Write a cover note'), '<div class="v2-rd-note">A short hello to the homeowner about the work. You read it before it goes on.</div>');
    else return '';
    out.push('<div class="v2-rd-note" role="status" aria-live="polite">' + esc(S.busy || S.msg) + '</div>');
    return out.join('');
  }
  function draw() {
    const h = html();
    box.hidden = !h;
    if (h === shown && (S.draft === null || box.querySelector('#v2cnText'))) return;   // a repaint of the builder never takes the cursor out of the box
    shown = h;
    box.innerHTML = h;
    const t = box.querySelector('#v2cnText');
    if (t) t.value = S.draft;
  }

  async function step(busy, fn) {
    const me = S;
    me.busy = busy; me.msg = ''; draw();
    try { await fn(me); } catch (e) { me.msg = (e && /^functions\/(failed-precondition|permission-denied|resource-exhausted)$/.test(e.code) && e.message) || 'That did not go through. Check your connection and try again.'; }
    me.busy = '';
    if (me === S) draw();
  }
  async function onClick(e) {
    const b = e.target.closest && e.target.closest('[data-cn]');
    if (!b || S.busy) return;
    const act = b.dataset.cn;
    if (act === 'write') await step('Writing…', async (me) => { const r = await call({ action: 'draft' }); if (typeof r.text === 'string' && r.text) { me.draft = r.text; me.msg = r.plain ? PLAIN[r.why] || PLAIN.model : ''; shown = ''; } });
    else if (act === 'use') await step('Checking…', async (me) => {
      const r = await call({ action: 'check', text: me.draft });
      if (me !== S) return;   // another estimate was opened meanwhile
      if (!r.ok) { me.msg = r.problem || 'That note can’t go on the estimate.'; return; }
      me.draft = null; host.set(r.text);
    });
    else if (act === 'edit') { S.draft = host.note; S.msg = ''; draw(); }
    else if (act === 'cancel') { S.draft = null; S.msg = ''; draw(); }
    else if (act === 'off') { S.msg = ''; host.set(null); }
  }

  function paint(el, h) {
    host = h;
    if (S.session !== h.session) { S = { session: h.session, draft: null, busy: '', msg: '' }; shown = ''; }
    if (box !== el) {
      box = el; shown = '';
      el.addEventListener('click', onClick);
      el.addEventListener('input', (e) => { if (e.target.id === 'v2cnText') S.draft = e.target.value; });
    }
    draw();
  }
  W.NBDEstimateCoverNote = { paint };
})();

/**
 * supplement-writer.js: the edit boxes for a supplement letter's own words, and "Draft the words" (2026-12-29).
 *
 * In the supplement window (supplement-ui.js) each line gets a box with the words that print under its reason, and the
 * letter gets a box for an opening. "Draft the words" asks the server (functions/supplement-writer.js) for a first draft
 * and puts it in those boxes for the person to change. A box they typed in is never written over. Nothing is saved until
 * they press Save Supplement, and nothing is sent. When the writer can't answer, the boxes stay as they are and the
 * letter prints the reasons they picked, as it always has.
 *
 * Loaded by supplement-ui.js only where flag supplementWriter is on; the server checks the same flag and who is asking.
 * tests/supplement-photo-log-and-writer-2026-12-29.test.js.
 */
(function (root) {
  'use strict';
  if (!root || !root.document || root.NBDSupplementWriter) return;

  const doc = root.document;
  const str = (v) => (v === null || v === undefined ? '' : String(v)).trim();
  const typed = new WeakSet();   // the lines (and the supplement, for its opening) whose box the person typed in
  let busy = null, said = { sup: null, text: '' }, boxes = [];

  const get = (o, sup) => (o === sup ? sup.opening : o.justification) || '';
  // An added line's letter falls back to `reason` when its justification is blank, so a cleared box clears both.
  function put(o, sup, text) {
    if (o === sup) { sup.opening = text; return; }
    o.justification = text;
    if ('reason' in o) o.reason = text;
  }
  function box(o, sup, label, rows) {
    const wrap = doc.createElement('label'), t = doc.createElement('textarea');
    wrap.className = 'sx-words';
    wrap.textContent = label;
    t.rows = rows; t.maxLength = 600; t.value = get(o, sup);
    t.addEventListener('input', () => { typed.add(o); put(o, sup, t.value); });
    wrap.appendChild(t);
    boxes.push({ o, t });
    return wrap;
  }
  const linesOf = (sup) => (sup.addedItems || []).concat(sup.modifiedItems || []);

  /** Draws the boxes into the window supplement-ui.js just painted. */
  function attach(modal, sup) {
    const reason = modal && modal.querySelector('#nbd-sup-reason');
    if (!sup || !reason || !reason.parentNode || modal.querySelector('.sx-writer')) return;
    boxes = [];
    const panel = doc.createElement('div'), btn = doc.createElement('button'), msg = doc.createElement('div');
    panel.className = 'sx-panel sx-writer';
    panel.appendChild(box(sup, sup, 'Opening words of the letter (you can leave this blank)', 2));
    btn.type = 'button'; btn.className = 'sx-btn-sm'; btn.textContent = busy === sup ? 'Drafting…' : 'Draft the words';
    btn.disabled = busy === sup || !linesOf(sup).length;
    msg.className = 'sx-meta sx-mt6'; msg.setAttribute('aria-live', 'polite');
    msg.textContent = said.sup === sup ? said.text : 'Pick a reason for each line first. The draft goes in the boxes for you to change. Nothing is saved until you press Save Supplement.';
    panel.appendChild(btn); panel.appendChild(msg);
    reason.parentNode.parentNode.insertBefore(panel, reason.parentNode.nextSibling);
    Array.from(modal.querySelectorAll('.nbd-sup-kind')).forEach((sel) => {
      const it = (sel.dataset.kind === 'modified' ? sup.modifiedItems : sup.addedItems || [])[Number(sel.dataset.idx)];
      if (it) sel.parentNode.insertBefore(box(it, sup, 'Words on this line', 2), sel.nextSibling);
    });
    btn.addEventListener('click', () => draft(sup, () => { if (doc.body.contains(btn)) { btn.disabled = true; btn.textContent = 'Drafting…'; } }));
  }

  /** What goes to the server: the line's words, quantity, reason and photo ids. Never a price or a cost. */
  const lineOf = (it) => ({ name: it.name, unit: it.unit, quantity: it.quantity, originalQuantity: it.originalQuantity, newQuantity: it.newQuantity, deltaQuantity: it.deltaQuantity, kind: it.kind,
    codeRef: it.codeRef, codeRefs: it.codeRefs, justification: it.justification, reason: it.reason, photoIds: (it.photos || []).map((p) => (p && typeof p === 'object' ? p.id : p)).filter(Boolean) });

  async function draft(sup, started) {
    const lines = linesOf(sup);
    if (busy || !lines.length) return;
    if (lines.some((l) => !l.kind)) return finish(sup, 'Pick why each line is needed first.');
    busy = sup; started();
    let text = '';
    try {
      if (!root._functions || !root._httpsCallable) {
        const mod = await import('/assets/vendor/firebase/10.12.2/firebase-functions.js');
        root._functions = root._functions || mod.getFunctions(); root._httpsCallable = root._httpsCallable || mod.httpsCallable;
      }
      const data = JSON.parse(JSON.stringify({ leadId: sup.leadId, estimateId: sup.parentEstimateId, reason: sup.reason, lines: lines.map(lineOf) }));
      const d = (await root._httpsCallable(root._functions, 'supplementDraft')(data)).data || {};
      if (d.source !== 'ai') {
        text = (d.why === 'nothing' ? 'The writer had nothing it could stand behind for these lines.' : 'The writer isn’t available right now.') + ' The letter still prints the reason you picked for each line.';
      } else {
        let wrote = 0, kept = 0;
        const fill = (o, words) => { if (!words) return; if (typed.has(o)) { kept++; return; } put(o, sup, words); wrote++; };
        fill(sup, d.opening);
        lines.forEach((l, i) => fill(l, (d.lines || [])[i]));
        text = 'Drafted ' + wrote + (wrote === 1 ? ' box.' : ' boxes.') + (kept ? ' Kept ' + kept + ' you typed yourself.' : '')
          + (d.dropped ? ' Left out ' + d.dropped + (d.dropped === 1 ? ' sentence' : ' sentences') + ' the supplement doesn’t back up or that can’t go to an insurer.' : '')
          + ' Read each one and change what isn’t right. Nothing is saved until you press Save Supplement.';
      }
    } catch (e) {
      console.warn('[supplement-writer]', e && (e.code || e.message));
      text = (/(failed-precondition|permission-denied|resource-exhausted|invalid-argument)$/.test(str(e && e.code)) && str(e.message)) || 'The writer isn’t available right now. The letter still prints the reason you picked for each line.';
    }
    busy = null;
    finish(sup, text);
  }
  /** Show what happened in the window as it stands now: it may have been painted again while the server answered. */
  function finish(sup, text) {
    said = { sup, text };
    boxes.forEach((b) => { if (b.o === sup || linesOf(sup).includes(b.o)) b.t.value = get(b.o, sup); });
    const panel = doc.querySelector('.sx-writer');
    if (!panel || !boxes.some((b) => b.o === sup)) return;
    const btn = panel.querySelector('button'), msg = panel.querySelector('[aria-live]');
    btn.disabled = false; btn.textContent = 'Draft the words'; msg.textContent = text;
  }

  root.NBDSupplementWriter = { attach, draft };
})(typeof window !== 'undefined' ? window : null);

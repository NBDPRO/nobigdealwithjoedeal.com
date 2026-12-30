/**
 * shingle-color-check.js: a photo of the shingle wrapper beside the color that was ordered, before
 * the old roof comes off (flag shingleColorCheck, off unless it is switched on; 2026-12-28).
 *
 * A wrong color found after tear-off is a roof nobody can finish that day. So:
 *   - customer page, under Production: the ordered shingle and color, the wrapper photo next to it,
 *     and two buttons, Right color and Wrong color;
 *   - the job sheet to the crew gains one line: check the wrapper and text a photo of it first;
 *   - dashboard, "Tomorrow's installs": one line on each job says whether that photo is in.
 *
 * It warns and never blocks. It sends nothing: the job sheet still goes from the person's own phone.
 * The photo is an ordinary job photo (PhotoEngine.uploadFromFile), so it sits with the rest.
 *
 * Saved: leads/{id}.shingleCheck { jobId, photoId, shingle, color, result: ''|'right'|'wrong', at, by }.
 * `shingle` and `color` are what was on order when the answer was given: a color changed later asks again.
 * The ordered color itself is only read, except where there is none and someone types it (jobColorChoice).
 *
 * Loaded by production.js (customer page) and dark-features.js (dashboard), both only with the flag on.
 * The top half is pure and require()-able: tests/shingle-color-check-2026-12-28.test.js.
 */
(function (root) {
  'use strict';

  var FLAG = 'shingleColorCheck';
  const str = (v) => (v === null || v === undefined ? '' : String(v)).trim();
  const norm = (v) => str(v).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  // "Charcoal" and "Timberline HDZ, Charcoal" are the same answer; "Charcoal" and "Slate" are not.
  const same = (a, b) => { const x = norm(a), y = norm(b); return !!x && !!y && ((' ' + x + ' ').includes(' ' + y + ' ') || (' ' + y + ' ').includes(' ' + x + ' ')); };
  const jobOf = (l) => { const j = str(l && l.activeJobId); return /^[A-Za-z0-9_-]{1,40}$/.test(j) ? j : 'j1'; };
  const PL = () => (root && root.NBDProductionLogic) || (typeof require === 'function' ? require('./production-logic.js') : null);
  const SW = () => (root && root.NBDScheduleWindow) || (typeof require === 'function' ? require('./schedule-window.js') : null);
  // roof-systems.js isShingleCode, which the customer page does not load (the test compares the two).
  const isShingle = (code) => /^RFG (240-|ARM-|CAM2-|GS-|SL-|PRES-|GM-|BK-|3T)/.test(str(code));
  // Signed and not finished: the only time the question matters.
  const OPEN = ['contract_signed', 'job_created', 'permit_pulled', 'materials_ordered', 'materials_delivered', 'crew_scheduled', 'install_in_progress'];
  const NEW_ROOF = ['full_replacement', 'full_replace', 'partial_replacement', 'new_construction'];
  const stageOf = (l) => str(l && (l._stageKey || l.stage)).toLowerCase();

  /**
   * What is on order for this job: { shingle, color, other }. The crew sheet saved for the job comes
   * first, because it is what the crew was sent. `other` is a second color on file that disagrees.
   */
  function ordered(lead, orders, estimates) {
    const l = lead || {}, job = jobOf(l);
    const cs = l.crewSheet && (l.crewSheet.jobId || 'j1') === job ? l.crewSheet : {};
    let shingle = str(cs.shingle);
    if (!shingle) {
      const items = [].concat.apply([], (orders || []).filter((o) => o && o.status !== 'cancelled').map((o) => o.items || []));
      const line = items.find((i) => i && isShingle(i.code));
      if (line) shingle = str(line.name);
    }
    if (!shingle) {
      const est = (estimates || []).find((e) => e && !e.deleted && e.id && e.id === (cs.estimateId || l.primaryEstimateId));
      const row = ((est && est.rows) || []).find((r) => r && isShingle(r.code));
      if (row) shingle = str(row.desc) || str(row.code);
    }
    const onJob = str(l.jobColorChoice) || str(l.shingleColor);
    const color = str(cs.color) || onJob;
    return { shingle, color, other: color && onJob && !same(color, onJob) ? onJob : '' };
  }

  /** Is this a job with new shingles on it? A gutter or siding job is never asked. */
  function applies(lead, o) {
    const l = lead || {};
    if (o && o.shingle) return true;
    // New siding is a full replacement too: when the trades are picked, roofing has to be one of them.
    if (Array.isArray(l.trades) && l.trades.length && !l.trades.some((t) => /^roof/.test(str(t)))) return false;
    return !!str(l.shingleColor) || NEW_ROOF.indexOf(str(l.subType)) !== -1 || NEW_ROOF.indexOf(str(l.workType)) !== -1;
  }

  /** The saved record for the job the lead describes now, or null. */
  function recordOf(lead) {
    const r = lead && lead.shingleCheck;
    return r && typeof r === 'object' && str(r.photoId) && (r.jobId || 'j1') === jobOf(lead) ? r : null;
  }

  /**
   * Where the check stands:
   *   'hide' not a job to ask about · 'nocolor' no ordered color on file · 'photo' no wrapper photo yet
   *   'answer' a photo, no answer yet · 'changed' the order changed after the answer · 'wrong' · 'right'
   * urgent: nobody has said the color is right, and the crew starts tomorrow, today, or already has.
   */
  function status(lead, orders, estimates, todayYmd) {
    const l = lead || {}, o = ordered(l, orders, estimates), rec = recordOf(l), stage = stageOf(l);
    const lost = l.deleted || (l._stageRole || l.stageRole) === 'lost';
    let state;
    if (lost || (OPEN.indexOf(stage) === -1 && !rec) || (!rec && !applies(l, o))) state = 'hide';
    else if (!rec) state = o.color ? 'photo' : 'nocolor';
    else if (rec.result !== 'right' && rec.result !== 'wrong') state = 'answer';
    else if ((o.color && !same(o.color, rec.color)) || (o.shingle && str(rec.shingle) && !same(o.shingle, rec.shingle))) state = 'changed';
    else state = rec.result;
    const range = PL().jobRange(l), start = range && range.start;
    const working = stage === 'install_in_progress';
    const near = working || (!!start && start <= SW().addDays(todayYmd, 1));
    const when = working ? 'The crew has started' : !near ? '' : start === todayYmd ? 'The crew starts today' : start < todayYmd ? 'The start day has passed' : 'The crew starts tomorrow';
    return { state, ordered: o, record: rec, urgent: OPEN.indexOf(stage) !== -1 && near && ['hide', 'right'].indexOf(state) === -1, when };
  }

  const named = (x) => [str(x.shingle), str(x.color)].filter(Boolean).join(', ') || 'blank';

  /** The line to act on, in plain words ('' = nothing to do). */
  function headline(s) {
    const lead = s.urgent && s.when ? s.when + '. ' : '';
    if (s.state === 'nocolor') return lead + 'No shingle color is on file for this job. Type the one that was ordered.';
    if (s.state === 'photo') return lead + 'No photo of the shingle wrapper yet. Get one before the old roof comes off.';
    if (s.state === 'answer') return lead + 'Read the color on the wrapper. Is it the one that was ordered?';
    if (s.state === 'changed') return lead + 'The order was ' + named(s.record) + ' when this photo was checked. Now it is ' + named(s.ordered) + '. Check it again.';
    if (s.state === 'wrong') return lead + 'The wrapper is not the ordered color. Keep the old roof on until the right shingles are there.';
    return '';
  }

  /** One line for a job in "Tomorrow's installs" ('' = not a job to ask about). */
  function tomorrowLine(s) {
    if (s.state === 'hide') return null;
    if (s.state === 'right') return { ok: true, text: 'Shingle color checked: ' + (s.record.color || 'right color') + '.' };
    return { ok: false, text: { nocolor: 'No shingle color on file, and no photo of the wrapper yet.', photo: 'No photo of the shingle wrapper yet.', answer: 'The wrapper photo is in. Nobody has said the color is right yet.',
      changed: 'The ordered shingle or color changed after the wrapper photo was checked.', wrong: 'The wrapper photo shows the wrong shingle color.' }[s.state] };
  }

  /** What the crew is asked on the job sheet ('' once the color is checked, or on a job with no shingles). */
  function sheetLine(s) {
    if (s.state === 'hide' || s.state === 'right') return '';
    const what = named(s.ordered);
    return 'Before tear-off: ' + (s.ordered.color ? 'check that the shingle wrapper says ' + what + '. Text me a photo of the wrapper. If it says anything else, stop and call me first.'
      : 'text me a photo of the shingle wrapper so I can check the color. Wait for my OK first.');
  }
  /** The job sheet with that line above the scope. */
  function withSheetLine(text, line) {
    if (!line) return text;
    const at = text.indexOf('\nScope: ');
    return at === -1 ? text + '\n\n' + line : text.slice(0, at) + '\n' + line + '\n' + text.slice(at);
  }

  /** An answer → the record to save. */
  function record(lead, o, photoId, result, nowIso, uid) {
    return { jobId: jobOf(lead), photoId: str(photoId), shingle: str(o.shingle).slice(0, 120), color: str(o.color).slice(0, 120), result: result === 'right' || result === 'wrong' ? result : '', at: nowIso, by: uid || null };
  }

  const api = { FLAG, same, isShingle, ordered, applies, recordOf, status, headline, tomorrowLine, sheetLine, withSheetLine, record };
  if (typeof module === 'object' && module.exports) module.exports = api;
  const doc = root && root.document;
  if (!doc || root.NBDShingleCheck) return;

  // ═══ the screen ══════════════════════════════════════════════════════
  const $ = (id) => doc.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toast = (m, k) => { if (typeof root.showToast === 'function') root.showToast(m, k); };
  const on = () => !!(root.NBDFlags && typeof root.NBDFlags.enabled === 'function' && root.NBDFlags.enabled(FLAG));
  const cp = () => (root.NBDProduction && root.NBDProduction._state) || {};
  const canWrite = () => (root._userClaims || {}).role !== 'viewer';
  const today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  const S = { lead: '', picking: false, busy: '', said: '', photos: {} };
  const now = () => { const c = cp(), l = c.lead || {}; return status(l, c.orders, root._customerEstimates, today()); };

  const photosHere = () => (root._allPhotos || []).filter((p) => p && p.id && (p.thumbUrl || p.url));
  const photoOf = (id) => S.photos[id] || photosHere().find((p) => p.id === id) || null;
  /** A photo the page has not listed (yet): read that one document. null = it is gone. */
  async function fetchPhoto(id) {
    if (!id || id in S.photos || photoOf(id) || !(root.getDoc && root.doc && root.db)) return;
    S.photos[id] = undefined;
    try { const s = await root.getDoc(root.doc(root.db, 'photos', id)); S.photos[id] = s.exists() ? Object.assign({ id }, s.data()) : null; } catch (_) { delete S.photos[id]; return; }
    render();
  }

  const btn = (act, label, cls, extra) => '<button type="button" class="btn ' + (cls || 'btn-ghost pr-small') + '" data-sc-act="' + act + '"' + (extra || '') + (S.busy ? ' disabled' : '') + '>' + label + '</button>';
  function photoHtml(rec) {
    if (!rec) return '<div class="sc-photo sc-empty">No photo yet</div>';
    const p = photoOf(rec.photoId);
    if (p) return '<button type="button" class="sc-photo" data-sc-act="view" aria-label="Open the wrapper photo"><img src="' + esc(p.url || p.thumbUrl) + '" alt="The shingle wrapper"></button>';
    return '<div class="sc-photo sc-empty">' + (rec.photoId in S.photos && S.photos[rec.photoId] === null ? 'This photo was deleted. Add it again.' : 'Loading the photo') + '</div>';
  }
  function bodyHtml(s) {
    const o = s.ordered, rec = s.record, line = headline(s);
    const file = (label, main) => '<label class="btn ' + (main ? 'btn-orange pr-save' : 'btn-ghost pr-small') + ' sc-file' + (S.busy ? ' sc-off' : '') + '">' + label + '<input type="file" accept="image/*" data-sc-file' + (S.busy ? ' disabled' : '') + '></label>';
    let h = line ? '<div class="' + (s.urgent || s.state === 'wrong' || s.state === 'changed' ? 'pr-warn' : 'pr-muted') + ' sc-line">' + esc(line) + '</div>' : '';
    if (o.other) h += '<div class="pr-warn">The crew sheet says ' + esc(o.color) + ' and the job says ' + esc(o.other) + '. Fix the one that is wrong.</div>';
    h += '<div class="sc-pair"><div class="sc-side"><div class="pr-h">Ordered</div><div class="sc-order"><div class="sc-color">' + (esc(o.color) || 'No color on file') + '</div>'
      + (o.shingle ? '<div class="sc-shingle">' + esc(o.shingle) + '</div>' : '') + '</div></div>'
      + '<div class="sc-side"><div class="pr-h">On the wrapper</div>' + photoHtml(rec) + '</div></div>';
    if (s.state === 'right') h += '<div class="sc-ok">✓ Right color' + (rec.at ? ', checked ' + esc(new Date(rec.at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })) : '') + '</div>';
    if (!canWrite()) return h;
    if (!o.color) h += '<form class="pr-row" data-sc-form><label class="pr-field">Color that was ordered<input type="text" id="scColor" maxlength="120" autocomplete="off"></label><button type="submit" class="btn btn-orange pr-save"' + (S.busy ? ' disabled' : '') + '>Save color</button></form>';
    if (rec && o.color && s.state !== 'right') h += '<div class="pr-row">' + btn('right', 'Right color', 'btn-orange pr-save') + btn('wrong', 'Wrong color') + '</div>';
    h += '<div class="pr-row">' + file(rec ? 'Add a different photo' : 'Add the wrapper photo', !rec && !!o.color) + (photosHere().length ? btn('pick', S.picking ? 'Close the photos' : 'Use one already on this job', '', ' aria-expanded="' + S.picking + '"') : '') + '</div>';
    if (S.picking) h += '<div class="sc-grid">' + photosHere().slice(0, 24).map((p) => '<button type="button" class="sc-thumb" data-sc-act="use" data-sc-id="' + esc(p.id) + '" aria-label="Use this photo' + (p.description ? ': ' + esc(p.description) : '') + '"><img loading="lazy" src="' + esc(p.thumbUrl || p.url) + '" alt=""></button>').join('') + '</div>';
    return h;
  }

  function render() {
    const host = $('productionPanel'), c = cp();
    let el = $('shingleCheck');
    if (!host || !host.parentNode || !c.lead) return;
    if (S.lead !== c.leadId) { S.lead = c.leadId; S.picking = false; S.busy = S.said = ''; }
    const s = now();
    if (!on() || s.state === 'hide') { if (el) el.hidden = true; return; }
    if (!el) {
      el = doc.createElement('div'); el.className = 'panel'; el.id = 'shingleCheck';
      host.parentNode.insertBefore(el, host.nextSibling);
    }
    // A color being typed is not wiped when the page refreshes under it.
    const typed = $('scColor') && $('scColor').value, focused = typed && doc.activeElement === $('scColor');
    el.hidden = false;
    el.innerHTML = '<div class="panel-head pr-head"><div class="panel-title">Shingle color check</div></div>' + bodyHtml(s)
      + '<div class="pr-msg" aria-live="polite">' + esc(S.busy || S.said) + '</div>';
    if (typed && $('scColor')) { $('scColor').value = typed; if (focused) $('scColor').focus(); }
    if (s.record) fetchPhoto(s.record.photoId);
  }

  async function save(patch) {
    const c = cp();
    await root.updateDoc(root.doc(root.db, 'leads', c.leadId), Object.assign({}, patch, { updatedAt: typeof root.serverTimestamp === 'function' ? root.serverTimestamp() : new Date() }));
    [c.lead, root._leadDoc, (root._leads || []).find((x) => x && x.id === c.leadId)].forEach((l) => { if (l) Object.assign(l, patch); });
  }
  const answer = (photoId, result) => { const c = cp(); return save({ shingleCheck: record(c.lead, now().ordered, photoId, result, new Date().toISOString(), (root._user && root._user.uid) || null) }); };

  /** One change at a time; a failure says so and leaves the page as it was. */
  async function run(label, work) {
    if (S.busy || !canWrite()) return;
    const lead = cp().leadId;
    S.busy = label; S.said = ''; render();
    try { await work(lead); } catch (e) { if (S.lead === lead) S.said = 'Not saved: ' + ((e && e.message) || 'try again') + '.'; }
    S.busy = ''; render();
  }
  const upload = (file) => run('Uploading the photo…', async (lead) => {
    const engine = () => (root.PhotoEngine && !root.PhotoEngine.__nbdLazyPhotosStub ? root.PhotoEngine : null);   // the stub answers nothing
    if (!engine() && root.ScriptLoader) await root.ScriptLoader.loadBundle('photos');
    if (!engine()) throw new Error('the photo uploader did not load');
    const p = await engine().uploadFromFile(lead, file, ['material_sample'], 'Shingle wrapper');
    if (p && p.held) { S.said = 'No signal. The photo is saved on this phone. Once it uploads, choose it from this customer\'s photos.'; return; }
    if (!p || !p.id) throw new Error('the photo did not upload');
    // Someone opened another customer meanwhile: the photo is on the right job, the answer waits there.
    if (cp().leadId !== lead) return;
    S.photos[p.id] = p; S.picking = false;
    await answer(p.id, '');
    if (typeof root.loadAllCustomerPhotos === 'function') Promise.resolve(root.loadAllCustomerPhotos(lead)).catch(() => {});
  });

  doc.addEventListener('change', (ev) => {
    const t = ev.target;
    if (t && t.hasAttribute && t.hasAttribute('data-sc-file') && t.files && t.files[0]) upload(t.files[0]);
  });
  doc.addEventListener('submit', (ev) => {
    if (!ev.target || !ev.target.hasAttribute || !ev.target.hasAttribute('data-sc-form')) return;
    ev.preventDefault();
    const v = str($('scColor') && $('scColor').value).slice(0, 120);
    if (!v) { S.said = 'Type the color first.'; render(); return; }
    run('Saving…', async () => { await save({ jobColorChoice: v }); if ($('scColor')) $('scColor').value = ''; toast('Color saved ✓', 'success'); });
  });
  doc.addEventListener('click', (ev) => {
    const t = ev.target && ev.target.closest && ev.target.closest('[data-sc-act]');
    if (!t) return;
    const act = t.getAttribute('data-sc-act'), rec = recordOf(cp().lead);
    if (act === 'pick') { S.picking = !S.picking; render(); }
    else if (act === 'use') { S.picking = false; run('Saving…', () => answer(t.getAttribute('data-sc-id'), '')); }
    else if (act === 'view') { const p = rec && photoOf(rec.photoId); if (p) root.open(p.url || p.thumbUrl, '_blank', 'noopener'); }
    else if ((act === 'right' || act === 'wrong') && rec) run('Saving…', async () => { await answer(rec.photoId, act); toast(act === 'right' ? 'Color checked ✓' : 'Marked as the wrong color', act === 'right' ? 'success' : 'warning'); });
  });

  // The crew's line rides on the job sheet both pages build. Flag off, this file is not here and the sheet is as it was.
  const L = root.NBDProductionLogic, plain = L.jobSheet;
  L.jobSheet = (o) => { const text = plain(o), a = o || {}; return on() ? withSheetLine(text, sheetLine(status(a.lead, a.orders, root._customerEstimates, today()))) : text; };

  // Dashboard: one line on each job in "Tomorrow's installs", put back whenever production.js draws the list again.
  let watched = null;
  function tomorrow() {
    const host = $('schedTomorrow');
    if (!host || !on()) return;
    if (watched !== host) { watched = host; new root.MutationObserver(tomorrow).observe(host, { childList: true }); }
    host.querySelectorAll('.pr-tom[data-pr-lead]').forEach((row) => {
      if (row.querySelector('.sc-tom')) return;
      const l = (root._leads || []).find((x) => x && x.id === row.getAttribute('data-pr-lead'));
      const line = l && tomorrowLine(status(l, [], (root._estimates || []).filter((e) => e && e.leadId === l.id), today()));
      if (!line) return;
      const d = doc.createElement('div');
      d.className = 'sc-tom ' + (line.ok ? 'sc-ok' : 'pr-warn'); d.textContent = (line.ok ? '✓ ' : '⚠ ') + line.text;
      row.insertBefore(d, row.children[1] || null);
    });
  }
  ['nbd:view-entered', 'nbd:data-refreshed', 'nbd:flags-loaded'].forEach((n) => root.addEventListener(n, () => { tomorrow(); if ($('shingleCheck')) render(); }));
  root.addEventListener('hashchange', () => root.setTimeout(tomorrow, 0));
  tomorrow();

  root.NBDShingleCheck = Object.assign({ render, _s: S }, api);
  if (root.ScriptLoader) root.ScriptLoader.load('/pro/css/shingle-color-check.css?v=1');
})(typeof window !== 'undefined' ? window : null);

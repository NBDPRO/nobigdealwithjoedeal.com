/**
 * photo-numbers.js: photo numbers on the customer page (J-128 C7, 2026-12-30, flag photoNumbers, off). Loaded by
 * production.js only while the flag is on; with it off the Photos tab is what it was.
 *
 *   on each photo    Internal #57, and Shared #7 or a Share button. The same line sits over the full-size view.
 *   above the grid   search by number or file name, how many are shared, and the papers that went out before the
 *                    shared photos last changed
 *   select bar       Share and Stop sharing for a whole selection, written in one go so the numbers run in order
 *
 * The numbers are read from leads/{id}/photoSets/{id}, which the server writes (functions/photo-set.js). A tap on
 * Share only marks the photo; its number arrives a moment later.
 */
(function () {
  'use strict';
  const L = window.NBDPhotoNumbersLogic;
  if (!L || window.NBDPhotoNumbers || !window.NBDFlags || !window.NBDFlags.enabled('photoNumbers')) return;

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toast = (m, k) => { if (typeof window.showToast === 'function') window.showToast(m, k || 'info'); };
  const $ = (id) => document.getElementById(id);
  const plural = (n, one, many) => n + ' ' + (n === 1 ? one : (many || one + 's'));
  const st = { leadId: '', set: null, papers: [], q: '', failed: false };
  const row = (id) => ((st.set && st.set.photos) || {})[id] || {};
  const photos = () => window._allPhotos || [];
  const day = (t) => { const n = L.ms(t); return n ? new Date(n).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + ', ' + new Date(n).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : ''; };

  const inside = (p) => (row(p.id).n ? 'Internal #' + row(p.id).n : 'Internal number coming');
  const outside = (p) => (!L.isShared(p) ? '' : row(p.id).on ? 'Shared #' + row(p.id).s : 'Shared, number coming');
  /** "Internal #57 · Shared #7 · DJI_0412.JPG" */
  const label = (p) => [inside(p), outside(p) || 'Not shared', p.filename].filter(Boolean).join(' · ');

  /** The badges customer-tasks-ui.js draws on a photo in the Photos tab, in place of its own Share badge. */
  function badges(p) {
    const s = outside(p);
    return '<span class="nbd-photo-badge pn-in">' + esc(inside(p)) + '</span>'
      + '<button type="button" class="nbd-photo-badge nbd-share-toggle ct-badge ' + (s ? 'ct-badge-shared' : 'ct-badge-share') + '" data-action="toggleHomeownerShare" data-arg="' + esc(p.id) + '" title="'
      + (s ? 'Everyone outside sees this photo. Tap to stop sharing it.' : 'Share with everyone outside: the homeowner’s page, insurance papers and reports') + '">' + esc(s || (p.source === 'homeowner' ? 'From the homeowner. Share' : 'Share')) + '</button>';
  }

  const filter = (list) => list.filter((p) => L.found(st.q, row(p.id), p.filename));

  function redraw() {
    const draw = (window.__NBD_CALL_REGISTRY || {}).redrawPhotos;
    if (draw) draw();
    head();
  }

  /** "Homeowner photo report, Dec 30, 11:20 AM. Shows photos 3, 5 and 9. Went to: State Farm" */
  function paperHtml(p) {
    const what = [];
    if (p.renumbered) what.push('Made before two customers were merged, so its numbers are not the ones used now.');
    if (p.shows.length) what.push('It shows ' + (p.shows.length === 1 ? 'photo ' : 'photos ') + L.say(p.shows) + ', which you’ve stopped sharing.');
    if (p.added.length) what.push('Shared since then: ' + L.say(p.added) + '.');
    if (!what.length) what.push('No longer shared: ' + L.say(p.takenBack) + '. This paper doesn’t show ' + (p.takenBack.length === 1 ? 'it.' : 'them.'));
    const who = [p.gaveTo].concat(p.emailedTo || []).filter(Boolean).join(', ');
    return '<li><b>' + esc(p.title) + '</b>, ' + esc(day(p.at)) + '. Shows ' + (p.nums && p.nums.length === 1 ? 'photo ' : 'photos ') + esc(L.say(p.nums || [])) + '. ' + esc(what.join(' '))
      + '<br><span class="pn-m">' + (who ? 'Went to: ' + esc(who) + '.' : p.linkMade ? 'A link to it was made.' : 'No record of who got it.') + '</span> <button type="button" class="pn-link" data-pn-gave="' + esc(p.id) + '">' + (p.gaveTo ? 'Change' : who ? 'Add a name' : 'Say who got it') + '</button></li>';
  }

  function head() {
    const box = $('photosByPhase');
    if (!box) return;
    let bar = $('pnBar');
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'pnBar'; bar.className = 'pn';
      bar.innerHTML = '<label class="pn-find"><span>Find a photo</span><input type="search" id="pnQ" placeholder="Number or file name" autocomplete="off"></label><p id="pnSay" aria-live="polite"></p><div id="pnOld"></div>';
      box.parentNode.insertBefore(bar, box);
      $('pnQ').addEventListener('input', (e) => { st.q = e.target.value; redraw(); });
      bar.addEventListener('click', onClick);
    }
    const all = photos(), nums = L.numbers(st.set), old = L.outOfDate(st.papers, st.set, st.leadId), hits = st.q.trim() ? filter(all).length : -1;
    $('pnSay').textContent = st.failed ? 'The photo numbers didn’t load. Check your signal and reload the page.'
      : hits >= 0 ? (hits ? plural(hits, 'photo') + ' found.' : 'No photo has that number or file name.')
      : !all.length ? '' : nums.length ? nums.length + ' of ' + plural(all.length, 'photo') + ' shared. The homeowner, insurance and anyone else outside get the same ' + (nums.length === 1 ? 'one.' : nums.length + '.')
      : 'None of these ' + plural(all.length, 'photo') + ' is shared yet. Share one and it becomes Shared #' + ((st.set && st.set.nextShared) || 1) + '.';
    $('pnOld').innerHTML = old.length ? '<details class="pn-old"' + (bar.dataset.open === '1' ? ' open' : '') + '><summary>' + plural(old.length, 'paper') + ' made before the shared photos changed</summary><ul>' + old.map(paperHtml).join('') + '</ul></details>' : '';
    const d = bar.querySelector('details');
    if (d) d.addEventListener('toggle', () => { bar.dataset.open = d.open ? '1' : ''; });
    bulkButtons();
  }

  async function onClick(e) {
    const b = e.target.closest('[data-pn-gave]');
    if (!b) return;
    const p = st.papers.find((x) => x.id === b.dataset.pnGave);
    if (!p || (window.NBDRole && window.NBDRole.guard && !window.NBDRole.guard())) return;
    const ask = window.nbdPrompt || ((m, v) => Promise.resolve(window.prompt(m, v)));
    const said = await ask('Who got this paper? A name is enough.', p.gaveTo || '');
    if (said == null) return;
    const gaveTo = String(said).trim().slice(0, 120);
    try {
      await window.updateDoc(window.doc(window.db, 'leads', st.leadId, 'photoPapers', p.id), { gaveTo });
      p.gaveTo = gaveTo; head();
    } catch (err) { console.warn('[photo-numbers] not saved:', err && err.message); toast('That didn’t save. Try again.', 'error'); }
  }

  function bulkButtons() {
    const bar = $('nbdPhotoBulkBar');
    if (!bar || $('pnShareAll')) return;
    const before = bar.querySelector('.nbd-bulk-delete');
    [['pnShareAll', 'Share', true], ['pnStopAll', 'Stop sharing', false]].forEach(([id, text, on]) => {
      const b = document.createElement('button');
      b.type = 'button'; b.id = id; b.className = 'nbd-bulk-cancel'; b.textContent = text;
      b.addEventListener('click', () => share([...(window._photoSelected || [])], on));
      bar.insertBefore(b, before);
    });
  }

  /** One write for up to 400 photos, so the numbers are given out together and run in order. */
  async function write(list, on) {
    for (let i = 0; i < list.length; i += 400) {
      const batch = window.writeBatch(window.db);
      list.slice(i, i + 400).forEach((p) => batch.update(window.doc(window.db, 'photos', p.id), Object.assign(L.sharePatch(p, on), on ? { sharedAt: window.serverTimestamp() } : {})));
      await batch.commit();
    }
    list.forEach((p) => {
      const here = window._photoById && window._photoById.get(p.id);
      [p, here].forEach((x) => { if (x) Object.assign(x, L.sharePatch(p, on)); });
    });
    if (st.leadId) redraw();
  }

  /** Share, or stop sharing, for everyone outside at once. → true when it was written. */
  async function share(ids, on) {
    if (window.NBDRole && window.NBDRole.guard && !window.NBDRole.guard()) return false;
    const by = window._photoById, list = ids.map((id) => by && by.get(id)).filter((p) => p && L.isShared(p) !== on);
    if (!list.length) { toast(on ? 'Already shared.' : 'None of those is shared.'); return false; }
    if (!on) {
      const nums = list.map((p) => row(p.id).s).filter(Boolean), made = st.papers.filter((p) => p.setOf === st.leadId && (p.nums || []).some((n) => nums.indexOf(n) !== -1)).length;
      const ask = window.nbdConfirm || ((m) => Promise.resolve(window.confirm(m)));
      if (!(await ask('Stop sharing ' + (list.length === 1 ? 'this photo' : list.length + ' photos') + ' with everyone outside?\n\n' + (made ? plural(made, 'paper') + ' you already made ' + (made === 1 ? 'shows' : 'show') + (list.length === 1 ? ' it. ' : ' some of them. ') : '')
        + 'A PDF someone already has can’t be taken back. ' + (list.length === 1 ? 'Its number is' : 'Their numbers are') + ' never given to another photo.'))) return false;
    }
    try { await write(list, on); } catch (err) {
      console.error('[photo-numbers] share failed:', err);
      toast('Could not change what’s shared. Check your signal and try again.', 'error');
      return false;
    }
    // A Before & After report that was waiting for shared photos (photo-report.js) builds now.
    if (on && window._currentLead && window._currentLead.beforeAfterReportPending === true) {
      Promise.resolve(window.NBDAutoBeforeAfter || (window.ScriptLoader && window.ScriptLoader.loadBundle('photos'))).then(() => window.NBDAutoBeforeAfter && window.NBDAutoBeforeAfter.afterPhoto(window._customerId)).catch(() => {});
    }
    toast(on ? plural(list.length, 'photo') + ' shared with everyone outside' : plural(list.length, 'photo') + ' no longer shared', 'success');
    return true;
  }

  // ── the full-size view ──
  function overLightbox() {
    const box = $('lightbox'), img = $('lightboxImg');
    if (!box || !img || $('pnBig')) return;
    const cap = document.createElement('div');
    cap.id = 'pnBig'; cap.className = 'pn-big';
    box.appendChild(cap);
    // The viewer only ever swaps the picture's address, so the photo is read back from it.
    const draw = () => { const src = img.getAttribute('src') || '', p = src && photos().concat(window._customerPhotos || []).find((x) => x && x.url === src); cap.textContent = p ? label(p) : ''; };
    new MutationObserver(draw).observe(img, { attributes: true, attributeFilter: ['src'] });
    draw();
  }

  // ── reading ──
  async function papers() {
    const s = await window.getDocs(window.collection(window.db, 'leads', st.leadId, 'photoPapers'));
    st.papers = s.docs.map((d) => Object.assign({}, d.data(), { id: d.id }));
  }
  async function start() {
    const id = window._customerId;
    if (!id || st.leadId === id || !window.db || !$('photosByPhase')) return;     // the dashboard loads this for its reports only
    Object.assign(st, { leadId: id, set: null, papers: [], q: '', failed: false });
    if (st.stop) { st.stop(); st.stop = null; }
    overLightbox();
    const got = (s) => { if (st.leadId !== id) return; st.set = s.exists() ? s.data() : null; st.failed = false; redraw(); };
    const bad = (e) => { console.warn('[photo-numbers] not loaded:', e && e.message); st.failed = true; head(); };
    const ref = window.doc(window.db, 'leads', id, 'photoSets', id);
    papers().then(head).catch((e) => console.warn('[photo-numbers] papers not loaded:', e && e.message));
    try {
      const listen = window.onSnapshot || (await import('/assets/vendor/firebase/10.12.2/firebase-firestore.js')).onSnapshot;
      st.stop = listen(ref, got, bad);
    } catch (e) { bad(e); }
  }

  /**
   * The photos a report may print (photo-report.js, both kinds): the shared set. asked: the ones the rep picked for
   * this report, or null. Anything asked for and not shared is shared first, on the rep's yes, so no paper can carry a
   * set of its own. → the photos, or null to stop (the reason is already on the screen).
   */
  async function forReport(all, asked, auto) {
    const want = asked || all.filter(L.isShared), hidden = want.filter((p) => !L.isShared(p));
    if (auto) return want.filter(L.isShared);
    // Never offers to share everything: which photos leave here is picked one by one or as a selection.
    if (!want.length) { toast('No photos are shared on this customer yet. Share the ones to send in the Photos tab, or pick them for this report.', 'error'); return null; }
    if (!hidden.length) return want;
    const ask = window.nbdConfirm || ((m) => Promise.resolve(window.confirm(m)));
    if (!(await ask(plural(hidden.length, 'photo') + ' you picked ' + (hidden.length === 1 ? 'isn’t' : 'aren’t') + ' shared yet.'
      + '\n\nShare ' + (hidden.length === 1 ? 'it' : 'all ' + hidden.length) + ' and make the report? The homeowner, insurance and anyone else outside all get the same shared photos.'))) return null;
    try { await write(hidden, true); } catch (err) {
      console.error('[photo-numbers] share failed:', err);
      toast('Those photos couldn’t be shared, so no report was made. Check your signal and try again.', 'error');
      return null;
    }
    return want.filter(L.isShared);
  }

  window.NBDPhotoNumbers = { start, badges, label, filter, share, forReport, refreshPapers: () => papers().then(head).catch(() => {}), _st: st };
  start();
})();

/**
 * roof-check-photos.js: a guided list of the photos a roof check needs (flag roofCheckPhotos, off unless it is
 * switched on; 2026-12-28).
 *
 * On the job's Photos tab, under Take photo: one card with how many parts have photos and what is missing. It
 * opens the list: the house, each slope, the lines where slopes meet and end, the parts on the roof, gutters
 * and trim, other roofs, and inside. Shoot opens the usual camera (photo-engine.js, burst: the camera stays
 * open, every shot is held on the phone first) with the part named on the screen, and each shot is saved with
 * that part's tag and location. Nothing is asked after the shot.
 *
 * A roof in good shape gets the same photos. A photo saved from here carries only WHERE it was taken, never a
 * condition and never a cause.
 *
 * What counts: any photo on the job with the part's tag, or with that location picked in Photo Review. A guess
 * the AI made does not count until the rep accepts it. The rep moves on by pressing Next, never by itself: an
 * extra shot of the chimney filed as a skylight is worse than one more tap.
 *
 * Nothing here blocks a stage, an estimate or a report. Saved on the lead: roofCheckList { skip: { part: true },
 * since, at, by }. `skip` is "Not on this roof"; `since` is set by Start a new check, and photos from before it
 * stay on the job but stop counting here.
 *
 * With jobPhotoLists on as well or instead (2026-12-29) the same list, screen and camera carry six lists: this one,
 * full roof, repair, gutters, siding and storm (js/photo-lists-data.js), each as the company edited it
 * (js/photo-lists-settings.js). The right one shows by itself and a tap picks another. Skipping asks for a reason,
 * a photo can be picked instead of taken, and the list says which photos are still on this phone. With only
 * roofCheckPhotos on, this screen is what it was on 2026-12-28.
 *
 * With guidedHouseWalk on (2026-12-29) a seventh list, the walk around the house, has a card of its own here and the
 * same screen, camera and saving. Its stops and drawings are in js/house-walk.js. On a siding or multi-trade job Take
 * photo opens the walk at the next stop without a photo (takeOver, called by photo-engine.js); "Just take photos"
 * gives the plain camera for the rest of the day on that job.
 *
 * Loaded by dark-features.js only with one of the three flags on. The rules are pure and in photo-lists-data.js:
 * tests/roof-check-photos-2026-12-28.test.js, tests/job-photo-lists-2026-12-29.test.js.
 */
(function (root) {
  'use strict';

  var FLAG = 'roofCheckPhotos';
  const D = (root && root.NBDPhotoLists) || (typeof require === 'function' ? require('./photo-lists-data.js') : null);
  if (!D) return;
  const { GROUPS, PARTS, partOf, shows, tally, build, nextOf, statusOf, ms } = D;
  const api = { FLAG, GROUPS, PARTS, partOf, shows, tally, build, nextOf, statusOf };
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (!root || !root.document || root.NBDRoofCheck) return;

  // ═══ the screen ══════════════════════════════════════════════════════
  const doc = root.document;
  const str = (v) => (v === null || v === undefined ? '' : String(v)).trim();
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toast = (m, k) => { if (typeof root.showToast === 'function') root.showToast(m, k); };
  const flag = (n) => !!(root.NBDFlags && root.NBDFlags.enabled(n));
  /** The six lists: their own flag, and the company's edits (photo-lists-settings.js) are here to read. */
  const multi = () => flag(D.FLAG) && !!root.NBDPhotoListStore;
  const listsOn = () => flag(FLAG) || multi();
  const W = () => root.NBDHouseWalk;
  const walkOn = () => !!W() && flag(W().FLAG);
  const isWalk = (list) => !!W() && list === W().ID;
  /** Skipping asks for a reason, a photo can be picked, uploads are counted: the six lists and the walk. */
  const rich = (list) => multi() || isWalk(list);
  const on = () => (listsOn() || walkOn()) && (root._userClaims || {}).role !== 'viewer';
  const leadOf = (id) => (root._leads || []).find((l) => l && l.id === id) || null;
  const nameOf = (l) => [str(l.firstName), str(l.lastName)].filter(Boolean).join(' ') || str(l.address).split(',')[0] || 'this job';
  // `up` = photos on this phone that have not reached the server, for the job in `upFor`.
  const S = { lead: '', list: D.ROOF_CHECK, failed: false, base: {}, shots: {}, cam: null, asking: '', up: [], upFor: '', upN: null, timer: null };

  // ── which list, and its shots ────────────────────────────────────────
  function templatesOf(l) {
    const all = Array.isArray(root._estimates) ? root._estimates : [];
    const e = all.find((x) => x && x.id === l.primaryEstimateId) || all.find((x) => x && x.leadId === l.id);
    return (e && e.sourceTemplates) || [];
  }
  const autoOf = (id) => D.autoList(leadOf(id), templatesOf(leadOf(id) || {}));
  /** The list on show: the one picked, until the job moves on to another list of its own. */
  function listFor(id) {
    if (!multi()) return D.ROOF_CHECK;
    const auto = autoOf(id), p = D.jobLists(leadOf(id)).pick;
    return p && p.over === auto && D.listOf(p.id) ? p.id : auto;
  }
  const checkOf = (id, list) => D.checkOf(leadOf(id), list || S.list);
  /** What the job started with; before that, the company's list as it is today. */
  function shotsOf(id, list) {
    if (isWalk(list)) return W().shotsFor(leadOf(id), templatesOf(leadOf(id) || {}));
    const own = D.startedWith(leadOf(id), list);
    return own.length ? own : multi() ? root.NBDPhotoListStore.shots(list) : D.shotsOf(list);
  }
  const jobOf = (id, list) => (rich(list) ? D.jobOf(leadOf(id)) : '');
  const cached = (id, list) => tally((root._photoCache || {})[id], checkOf(id, list).since, shotsOf(id, list), jobOf(id, list));
  /** Photos on the job, or, right after a shoot, the ones still on their way up from this phone. */
  function counts(id, list) {
    const c = cached(id, list);
    if (S.lead === id && S.list === list) Object.keys(c).forEach((k) => { c[k] = Math.max(c[k], (S.base[k] || 0) + (S.shots[k] || 0)); });
    return c;
  }
  const view = (id, list) => build(counts(id, list), checkOf(id, list), shotsOf(id, list));
  const loaded = (id) => !root.NBDPhotoCache || root.NBDPhotoCache.isLoaded(id);
  const titleOf = (list) => (isWalk(list) ? W().NAME : D.listOf(list).name + ' photos');

  // ── still uploading ──────────────────────────────────────────────────
  const minePending = (id) => { const uid = root._user && root._user.uid; return (r) => !!r && r.leadId === id && (!r.uid || r.uid === uid) && r.kind !== 'knock' && !(r.capture && r.capture.edit); };
  const upTally = (id, list) => tally(S.upFor === id ? S.up : [], checkOf(id, list).since, shotsOf(id, list));
  const upText = (n) => (n ? n + (n === 1 ? ' photo is' : ' photos are') + ' still uploading from this phone.' : '');
  /** Photos of this list on the phone. One photo can show two shots, so it is not the sum of the shots. */
  const upTotal = (id, list) => { const since = ms(checkOf(id, list).since), shots = shotsOf(id, list); return (S.upFor === id ? S.up : []).filter((r) => ms(r.timestamp) >= since && shots.some((s) => shows(r, s.id))).length; };
  const isOpen = () => { const bg = doc.getElementById('roofCheckModal'); return !!bg && bg.classList.contains('open'); };
  /** The queue is read again only when its length changed: every read builds each photo again. */
  async function watchUploads(id) {
    const store = root.NBDPhotoQueueStore;
    if (!(multi() || walkOn()) || !store || typeof store.all !== 'function') return;
    if (S.timer) { clearTimeout(S.timer); S.timer = null; }
    const n = typeof store.count === 'function' ? await store.count().catch(() => null) : null;
    if (n === null || n !== S.upN || S.upFor !== id) {
      const rows = n === 0 ? [] : (await store.all().catch(() => null)) || [];
      const was = S.upFor === id ? S.up.length : 0;
      S.up = rows.filter(minePending(id)).map((r) => ({ tags: r.tags, location: r.location, timestamp: r.timestamp }));
      S.upFor = id; S.upN = n;
      if (was !== S.up.length) redraw();
    }
    if (!S.timer && S.upFor === id && (S.up.length || S.cam || (S.lead === id && isOpen()))) S.timer = setTimeout(() => { S.timer = null; watchUploads(id); }, 4000);
  }

  // ── drawing ──────────────────────────────────────────────────────────
  /** The six lists, one tap each. */
  const chips = (id, list) => '<div class="rc-lists" role="group" aria-label="Photo list">' + D.LISTS.map((l) => '<button type="button" class="rc-chip" data-rc="pick" data-rc-list="' + l.id + '" data-rc-lead="' + esc(id) + '" aria-pressed="' + (l.id === list) + '">' + esc(l.name) + '</button>').join('') + '</div>';

  /** The card on the Photos tab (customer-photo-hub.js draws it). */
  function card(id) {
    return on() && leadOf(id) ? (listsOn() ? listCard(id) : '') + (walkOn() ? walkCard(id) : '') : '';
  }
  function walkCard(id) {
    const list = W().ID, v = view(id, list), wait = !loaded(id), left = v.missing.length;
    if (S.upFor !== id) watchUploads(id);
    const up = upText(upTotal(id, list));
    return '<div class="rc-card"><div class="rc-card-t"><b>' + esc(W().NAME) + '</b><span>' + (wait ? 'Loading photos…' : v.done + ' of ' + v.total + ' shots have photos') + '</span></div>'
      + (wait ? '' : '<div class="rc-card-m">' + (left ? 'Next: ' + esc(v.missing[0].label) : 'Every side is taken or skipped.') + '</div>')
      + (up ? '<div class="rc-card-m rc-up">' + up + '</div>' : '')
      + '<div class="rc-walk-b">' + (wait || left ? '<button type="button" class="cph-btn" data-rc="walk" data-rc-lead="' + esc(id) + '">📷 ' + (!wait && v.done ? 'Keep going' : 'Start the walk') + '</button>' : '')
      + '<button type="button" class="cph-btn" data-rc="open" data-rc-list="' + list + '" data-rc-lead="' + esc(id) + '">See the shots</button></div></div>';
  }
  function listCard(id) {
    const many = multi(), list = listFor(id), v = view(id, list), wait = !loaded(id), names = v.missing.map((r) => r.label);
    if (many) { root.NBDPhotoListStore.load(); if (S.upFor !== id) watchUploads(id); }
    const up = many ? upText(upTotal(id, list)) : '';
    return '<div class="rc-card"><div class="rc-card-t"><b>' + esc(titleOf(list)) + '</b><span>' + (wait ? 'Loading photos…' : v.done + ' of ' + v.total + (many ? ' shots' : ' parts') + ' have photos') + '</span></div>'
      + (wait ? '' : '<div class="rc-card-m">' + (names.length ? 'Missing: ' + esc(names.slice(0, 4).join(', ')) + (names.length > 4 ? ' and ' + (names.length - 4) + ' more' : '') : many ? 'Every shot on the list is taken or skipped.' : 'Every part on the list has photos.') + '</div>')
      + (up ? '<div class="rc-card-m rc-up">' + up + '</div>' : '')
      + '<button type="button" class="cph-btn" data-rc="open" data-rc-lead="' + esc(id) + '">Open the list</button>' + (many ? chips(id, list) : '') + '</div>';
  }

  const example = (id) => (multi() && !isWalk(S.list) ? root.NBDPhotoListStore.pic(S.list, id) : '');
  const exampleHtml = (id) => { const pic = example(id); return pic ? '<img class="rc-ex" src="' + esc(pic) + '" alt="Example">' : ''; };
  /** Why a shot is skipped: the usual reasons, or a few words. `attr`: the list listens on data-rc, the camera on data-rc-cam. */
  function whyHtml(s, attr) {
    return '<div class="rc-why"><b>Why skip it?</b><div class="rc-why-b">' + D.reasonsFor(s).map((r) => '<button type="button" ' + attr + '="why" data-rc-why="' + esc(r) + '">' + esc(r) + '</button>').join('') + '</div>'
      + '<label>Another reason<input type="text" class="rc-why-in" maxlength="' + D.MAX.reason + '" autocomplete="off"></label>'
      + '<div class="rc-why-b"><button type="button" ' + attr + '="why">Save reason</button><button type="button" ' + attr + '="why-off">Cancel</button></div></div>';
  }
  function rowHtml(r, many, up) {
    const act = (what, words, cls, label) => '<button type="button" class="btn ' + cls + '" data-rc="' + what + '" aria-label="' + esc(label) + '">' + words + '</button>';
    return '<li class="rc-row' + (r.missing ? ' is-missing' : r.off ? ' is-off' : r.done ? ' is-done' : ' is-extra') + '" data-rc-part="' + r.id + '">' + exampleHtml(r.id) + '<div class="rc-what"><b>' + esc(r.label) + '</b>'
      + '<span class="rc-tip">' + esc(r.tip) + '</span><span class="rc-stat">' + (r.done ? '✓ ' : '') + esc(statusOf(r)) + (up ? '<i class="rc-up">, ' + up + ' still uploading</i>' : '') + '</span></div>'
      + (many && S.asking === r.id ? whyHtml(shotsOf(S.lead, S.list).find((s) => s.id === r.id), 'data-rc') : '<div class="rc-btns">' + (r.off ? '<button type="button" class="btn btn-ghost" data-rc="back">Put it back</button>'
        : act('shoot', '📷 Shoot', r.missing ? 'btn-orange' : 'btn-ghost', 'Shoot ' + r.label)
          + (many ? act('files', 'Pick a photo', 'btn-ghost', 'Pick a photo for ' + r.label) + (!r.count ? act('ask', 'Skip', 'btn-ghost', 'Skip ' + r.label) : '')
            : !r.count && r.no ? act('skip', esc(r.no), 'btn-ghost', r.label + ': ' + r.no) : '')) + '</div>') + '</li>';
  }
  /** Rows under their headings, in the list's own order. */
  function rowsHtml(v, many) {
    const up = many ? upTally(S.lead, S.list) : {};
    let out = '', group = null;
    v.rows.forEach((r) => {
      if (r.group !== group) { out += (group === null ? '' : '</ul>') + '<h3 class="rc-h">' + esc(r.group) + '</h3><ul class="rc-list">'; group = r.group; }
      out += rowHtml(r, many, up[r.id] || 0);
    });
    return out + (group === null ? '' : '</ul>');
  }
  function render() {
    const bg = doc.getElementById('roofCheckModal'), l = leadOf(S.lead);
    if (!bg || !l) return;
    const many = rich(S.list), v = view(S.lead, S.list), since = ms(checkOf(S.lead).since), ready = loaded(S.lead);
    const box = bg.querySelector('.rc-body'), top = bg.querySelector('.modal').scrollTop;
    const mine = doc.activeElement && box.contains(doc.activeElement) ? doc.activeElement : null;
    const spot = mine && mine.closest('[data-rc-part]') ? [mine.closest('[data-rc-part]').getAttribute('data-rc-part'), mine.getAttribute('data-rc')] : null;
    const typed = many && S.asking ? (box.querySelector('.rc-why-in') || {}).value || '' : '';
    bg.querySelector('.rc-title').textContent = titleOf(S.list);
    bg.querySelector('.rc-for').textContent = nameOf(l);
    const what = many ? 'shots' : 'parts', up = many ? upText(upTotal(S.lead, S.list)) : '';
    box.innerHTML = (many && !isWalk(S.list) ? chips(S.lead, S.list) : '') + (!ready ? '<p class="rc-sum">' + (S.failed ? 'The photos on this job did not load, so the list cannot say what is missing. Check the connection and open it again.' : 'Loading the photos on this job…') + '</p>'
      : '<p class="rc-sum"><b>' + v.done + ' of ' + v.total + '</b> ' + what + ' have photos' + (v.missing.length ? ', ' + v.missing.length + ' still missing.' : '. Nothing is missing.') + '</p>'
        + (up ? '<p class="rc-note rc-up">' + up + '</p>' : '')
        + '<p class="rc-note">' + (S.list === D.ROOF_CHECK ? 'Take the same photos when the roof is in good shape. Sound parts count too.' : 'Each photo is saved on this job under the shot you press.') + (since ? ' Counting photos since ' + esc(new Date(since).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })) + '.' : '') + '</p>'
        + (v.missing.length ? '<button type="button" class="btn btn-orange rc-go" data-rc="next">📷 Shoot what is missing</button>' : '')
        + rowsHtml(v, many)
        + '<button type="button" class="btn btn-ghost rc-new" data-rc="new">' + (S.list === D.ROOF_CHECK ? 'Start a new check' : isWalk(S.list) ? 'Start a new walk' : 'Start this list again') + '</button>');
    bg.querySelector('.modal').scrollTop = top;
    if (typed && box.querySelector('.rc-why-in')) box.querySelector('.rc-why-in').value = typed;
    if (spot) {
      const row = box.querySelector('[data-rc-part="' + spot[0] + '"]');
      const next = row && ((spot[1] ? row.querySelector('[data-rc="' + spot[1] + '"]') : row.querySelector('.rc-why-in')) || row.querySelector('button'));
      if (next) next.focus({ preventScroll: true });
    }
  }
  const redraw = () => { render(); if (root.CustomerPhotoHub) root.CustomerPhotoHub.refresh(); if (S.cam) S.cam.paint(); };

  /** Shots from an earlier visit that are still waiting on this phone. */
  async function waiting(id, openedAt) {
    const store = root.NBDPhotoQueueStore, list = S.list, from = ms(checkOf(id, list).since);
    if (!store || typeof store.all !== 'function') return;
    const rows = ((await store.all().catch(() => [])) || []).filter((r) => minePending(id)(r) && ms(r.timestamp) <= openedAt && ms(r.timestamp) >= from);
    if (S.lead !== id || S.list !== list || !rows.length) return;
    const up = cached(id, list), held = tally(rows, 0, shotsOf(id, list));
    Object.keys(up).forEach((k) => { S.base[k] = up[k] + held[k]; });
    redraw();
  }

  /** `list`: the walk. Without it, the list this job gets. */
  async function open(id, list) {
    if (!on() || !leadOf(id) || (list ? !(walkOn() && isWalk(list)) : !listsOn())) return;
    let bg = doc.getElementById('roofCheckModal');
    if (!bg) {
      bg = doc.createElement('div'); bg.className = 'modal-bg'; bg.id = 'roofCheckModal';
      bg.innerHTML = '<div class="modal rc-modal" role="dialog" aria-modal="true" aria-labelledby="rcTitle"><button type="button" class="modal-close" data-rc="close" aria-label="Close">✕</button>'
        + '<h2 class="rc-title" id="rcTitle">Roof check photos</h2><div class="rc-for"></div><div class="rc-body" aria-live="polite"></div></div>';
      doc.body.appendChild(bg);
    }
    const shown = show(id, list);
    if (root.nbdModal) root.nbdModal.open(bg, { onClose: () => { if (root.CustomerPhotoHub) root.CustomerPhotoHub.refresh(); } }); else bg.classList.add('open');
    await shown;
  }
  /** Draw this job's list in the open window, then again once its photos and the phone's own are counted. */
  async function show(id, which) {
    S.lead = id; S.list = which || listFor(id); S.base = {}; S.shots = {}; S.failed = false; S.asking = '';
    render();
    const now = Date.now(), list = S.list;
    if (!loaded(id)) { await root.NBDPhotoCache.ensure([id]); if (S.lead !== id) return; S.failed = !loaded(id); redraw(); }
    if (S.list !== list) return;
    // What is up now is the floor, so a shot that finishes uploading is not counted twice.
    S.base = cached(id, list);
    await waiting(id, now);
    watchUploads(id);
  }
  function close() {
    const bg = doc.getElementById('roofCheckModal');
    if (root.nbdModal) root.nbdModal.close(bg); else if (bg) bg.classList.remove('open');
  }

  // ── saving ───────────────────────────────────────────────────────────
  const stamp = () => ({ at: new Date().toISOString(), by: (root._user && root._user.uid) || null });
  /** Shown at once. With no signal the write waits on the phone, so a second tap must not wait for the first. */
  async function write(l, field, path, before, mine, said) {
    l[field] = mine.whole;
    redraw();
    try {
      await root.updateDoc(root.doc(root.db, 'leads', l.id), { [path]: mine.part });
      if (said) toast(said, 'success');
      return true;
    } catch (e) {
      if (l[field] === mine.whole) { if (before) l[field] = before; else delete l[field]; }
      redraw();
      toast('Not saved: ' + ((e && e.message) || 'try again'), 'error');
      return false;
    }
  }
  /** One key of photoLists.{job}: a list, or the pick. */
  function writeJob(l, key, value, said) {
    const job = D.jobOf(l) || D.FIRST_JOB, all = l.photoLists || {};
    return write(l, 'photoLists', 'photoLists.' + job + '.' + key, l.photoLists, { part: value, whole: Object.assign({}, all, { [job]: Object.assign({}, all[job], { [key]: value }) }) }, said);
  }
  async function save(id, patch, said, onList) {
    const l = leadOf(id), list = onList || S.list;
    if (!l) return false;
    const before = checkOf(id, list), mine = Object.assign({ skip: {} }, before, patch, stamp());
    // The job keeps the list it starts with. Not until the company's edits are read: then the next save does it.
    if (multi() && !isWalk(list) && !patch.shots && !D.startedWith(l, list).length && root.NBDPhotoListStore.ready()) mine.shots = D.cleanShots(shotsOf(id, list));
    return list === D.ROOF_CHECK ? write(l, 'roofCheckList', 'roofCheckList', l.roofCheckList, { part: mine, whole: mine }, said) : writeJob(l, list, mine, said);
  }
  function mark(id, part, off, why) {
    const c = checkOf(id), skip = Object.assign({}, c.skip), patch = { skip };
    if (off) skip[part] = true; else delete skip[part];
    if (why || (c.why && c.why[part])) { patch.why = Object.assign({}, c.why); if (off && why) patch.why[part] = why; else delete patch.why[part]; }
    return save(id, patch);
  }
  /** The first photo starts the list on this job. */
  const begin = (id) => { if (multi() && !isWalk(S.list) && root.NBDPhotoListStore.ready() && !D.startedWith(leadOf(id), S.list).length) save(id, {}); };
  function pick(id, list) {
    const l = leadOf(id);
    if (!l || !multi() || !D.listOf(list)) return;
    const auto = autoOf(id);
    if (listFor(id) !== list) writeJob(l, 'pick', list === auto ? null : Object.assign({ id: list, over: auto }, stamp()));
    if (S.lead === id && isOpen()) show(id);
    if (root.CustomerPhotoHub) root.CustomerPhotoHub.refresh();
  }

  // ═══ the camera ══════════════════════════════════════════════════════
  const engine = () => (root.PhotoEngine && !root.PhotoEngine.__nbdLazyPhotosStub ? root.PhotoEngine : null);
  async function ready() {
    if (!engine() && root.ScriptLoader) await root.ScriptLoader.loadBundle('photos').catch(() => null);
    if (!engine()) toast('The camera is still loading. Try again in a moment.', 'warning');
    return !!engine();
  }
  const partFor = (id, list, at) => { if (isWalk(list)) return W().partOf(at); const s = shotsOf(id, list).find((x) => x.id === at); return { id: s.id, tags: D.tagsOf(s), location: D.placeOf(s) }; };
  /** `n` more photos of this shot are on the phone. */
  function took(id, list, part, n) {
    if (S.lead !== id || S.list !== list) return;
    S.shots[part] = Math.max(0, (S.shots[part] || 0) + n); S.upN = null;
    redraw();
  }
  /** `auto`: the walk started by itself, so the plain camera is one tap away. */
  async function shoot(id, first, auto) {
    let at = first, el = null, press = null, asking = false;
    const list = S.list, walking = isWalk(list);
    const guide = {
      auto: !!auto,
      part() { return partFor(id, list, at); },
      mount(modal) {
        el = doc.createElement('div'); el.className = 'rc-cam' + (walking ? ' is-walk' : ''); el.setAttribute('aria-live', 'polite');
        if (walking) W().mount(modal.querySelector('.pe-cam-viewfinder'));
        modal.querySelector('.pe-cam-viewfinder').appendChild(el);
        const moveTo = (next) => { at = next || at; asking = false; guide.paint(); };
        press = (ev) => {
          const t = ev.target.closest('[data-rc-cam]');
          if (!t) return;
          const go = t.getAttribute('data-rc-cam');
          if (go === 'skip') { const was = at; at = nextOf(view(id, list), at) || at; mark(id, was, true); guide.paint(); }
          else if (go === 'ask') { asking = true; guide.paint(); }
          else if (go === 'why-off') moveTo(at);
          else if (go === 'why') {
            const why = reasonFrom(t, el);
            if (!why) return;
            const was = at;
            mark(id, was, true, why); moveTo(nextOf(view(id, list), was));
          }
          else if (go === 'next') moveTo(nextOf(view(id, list), at));
          else if (go === 'level') W().askLevel().then(guide.paint);
          else if (go === 'plain') { rest(id); modal.querySelector('#cam-back-btn').click(); engine().openCamera(id); }
          else modal.querySelector('#cam-back-btn').click();
        };
        el.addEventListener('click', press);
        guide.paint();
      },
      paint() {
        if (!el || !el.isConnected) return;
        const many = rich(list), v = view(id, list), r = v.rows.find((x) => x.id === at), next = nextOf(v, at), s = shotsOf(id, list).find((x) => x.id === at);
        // A redraw behind the reason box must not wipe what is being typed.
        if (!r || (asking && el.querySelector('.rc-why'))) return;
        if (walking) W().aim(at);
        const none = walking && !loaded(id) ? 'Earlier photos not loaded' : 'No photo yet';
        el.innerHTML = (walking ? W().plan(at, v.rows) : '') + '<div class="rc-cam-t"><b>' + esc(r.label) + '</b><span>' + (r.done ? '✓ ' : '') + (r.count ? esc(statusOf(r)) : none) + (walking ? ', ' + W().place(at, v.rows) : '') + '</span></div><div class="rc-cam-tip">' + exampleHtml(r.id) + esc(r.tip) + '</div>'
          + (asking ? whyHtml(s, 'data-rc-cam') : '<div class="rc-cam-b">'
          + (!r.count && (many ? !r.off : next && r.no) ? '<button type="button" data-rc-cam="' + (many ? 'ask' : 'skip') + '">' + (many ? 'Skip' : esc(r.no)) + '</button>' : '')
          + (next ? '<button type="button" class="on" data-rc-cam="next">Next: ' + esc(v.rows.find((x) => x.id === next).label) + ' ›</button>' : '<button type="button" class="on" data-rc-cam="end">' + (v.missing.length ? 'Back to the list' : walking ? 'All done' : 'All done. Back to the list') + '</button>')
          + (walking && W().canAsk() ? '<button type="button" data-rc-cam="level">Show a level</button>' : '')
          + (auto ? '<button type="button" data-rc-cam="plain">Just take photos</button>' : '') + '</div>');
      },
      shot(p, n) { begin(id); took(id, list, p.id, n === undefined ? 1 : n); },
      done() { S.cam = null; if (walking) W().unmount(); redraw(); watchUploads(id); },
    };
    if (!(await ready())) return;
    S.cam = guide;
    engine().openCamera(id, guide);
    watchUploads(id);
  }
  // ── the walk ─────────────────────────────────────────────────────────
  // Jobs where the rep asked for the plain camera today: kept on this phone, and forgotten tomorrow.
  const REST = 'nbd_house_walk_rest', today = () => new Date().toDateString();
  const jobKey = (id) => id + '/' + D.jobOf(leadOf(id));
  let resting = null, starting = '';
  function rested() {
    if (!resting) { try { resting = JSON.parse(root.localStorage.getItem(REST)); } catch (_) { /* no storage: this page only */ } }
    if (!resting || resting.day !== today() || !Array.isArray(resting.jobs)) resting = { day: today(), jobs: [] };
    return resting;
  }
  function rest(id, wake) {
    const r = rested(), key = jobKey(id);
    r.jobs = r.jobs.filter((k) => k !== key).concat(wake ? [] : [key]);
    try { root.localStorage.setItem(REST, JSON.stringify(r)); } catch (_) { /* as above */ }
  }
  /** Open the camera at the next stop with no photo. What is on the job and on the phone is counted first, briefly. */
  async function walk(id, auto) {
    if (!on() || !walkOn() || !leadOf(id) || starting) return;
    const list = W().ID;
    starting = id;
    try {
      await Promise.race([show(id, list), new Promise((r) => setTimeout(r, 2500))]);
      if (S.lead !== id || S.list !== list) return;
      const next = view(id, list).missing[0];
      if (next) await shoot(id, next.id, auto);
      else if (auto) { rest(id); engine().openCamera(id); }
      else open(id, list);
    } finally { starting = ''; }
  }
  /** photo-engine.js asks before it opens the plain camera. true = the walk has it. */
  function takeOver(id) {
    if (!id || !on() || !walkOn() || !leadOf(id)) return false;
    if (rested().jobs.indexOf(jobKey(id)) !== -1 || !W().kindOf(leadOf(id), templatesOf(leadOf(id))).auto) return false;
    if (!starting) walk(id, true);
    return true;
  }

  /** A photo from the phone's own pictures, saved the way a shot is: held on the phone first, then sent. */
  function pickFiles(id, at) {
    const list = S.list, input = doc.createElement('input');
    input.type = 'file'; input.accept = 'image/*'; input.multiple = true;
    input.addEventListener('change', async () => {
      const files = Array.from(input.files || []);
      if (!files.length || !(await ready())) return;
      const r = await engine()._burst.saveFallbackFiles(files, id, partFor(id, list, at));
      if (r && r.held) { begin(id); took(id, list, at, r.held); watchUploads(id); }
    });
    input.click();
  }
  /** The reason on the button, or the one typed beside it. */
  function reasonFrom(t, box) {
    const typed = box.querySelector('.rc-why-in'), why = D.cleanReason(t.getAttribute('data-rc-why') || (typed && typed.value));
    if (!why) toast('Pick a reason or type a few words.', 'warning');
    return why;
  }

  async function startNew(id) {
    const list = S.list, name = list === D.ROOF_CHECK ? 'a new roof check' : isWalk(list) ? 'a new walk' : 'this list again';
    const q = 'Start ' + name + '? Every photo stays on the job. Photos taken before now stop counting on this list.';
    const ask = root.nbdConfirm || ((m) => Promise.resolve(root.confirm(m)));
    if (!(await ask(q)) || S.list !== list) return;
    S.base = {}; S.shots = {}; S.asking = '';
    const patch = { since: new Date().toISOString() }, c = checkOf(id, list);
    if (rich(list)) {
      // A new start is today's list. "Not on this roof" still holds; a reason from the last visit does not.
      if (!isWalk(list) && root.NBDPhotoListStore.ready()) patch.shots = D.cleanShots(root.NBDPhotoListStore.shots(list));
      const why = c.why || {}, no = (part) => (shotsOf(id, list).find((s) => s.id === part) || {}).no;
      patch.skip = {}; patch.why = {};
      Object.keys(c.skip || {}).forEach((part) => { if (!why[part] || why[part] === no(part)) { patch.skip[part] = c.skip[part]; if (why[part]) patch.why[part] = why[part]; } });
    }
    if (isWalk(list)) rest(id, true);
    save(id, patch, list === D.ROOF_CHECK ? 'New roof check started' : isWalk(list) ? 'New walk started' : 'List started again', list);
  }

  doc.addEventListener('click', (ev) => {
    const t = ev.target && ev.target.closest && ev.target.closest('[data-rc]');
    if (!t) return;
    const what = t.getAttribute('data-rc'), row = t.closest('[data-rc-part]'), part = row && row.getAttribute('data-rc-part');
    if (what === 'open') open(t.getAttribute('data-rc-lead'), t.getAttribute('data-rc-list') || '');
    else if (what === 'walk') walk(t.getAttribute('data-rc-lead'));
    else if (what === 'pick') pick(t.getAttribute('data-rc-lead'), t.getAttribute('data-rc-list'));
    else if (what === 'close') close();
    else if (!S.lead) return;
    else if (what === 'shoot') shoot(S.lead, part);
    else if (what === 'files') pickFiles(S.lead, part);
    else if (what === 'next') { const v = view(S.lead, S.list); if (v.missing.length) shoot(S.lead, v.missing[0].id); }
    else if (what === 'skip') mark(S.lead, part, true);
    else if (what === 'ask') { S.asking = part; render(); const box = doc.querySelector('#roofCheckModal .rc-why button'); if (box) box.focus({ preventScroll: true }); }
    else if (what === 'why-off') { S.asking = ''; render(); }
    else if (what === 'why') { const why = reasonFrom(t, row); if (why) { S.asking = ''; mark(S.lead, part, true, why); } }
    else if (what === 'back') mark(S.lead, part, false);
    else if (what === 'new') startNew(S.lead);
  });
  root.addEventListener('nbd:photos-loaded', render);
  root.addEventListener('nbd:photo-lists-loaded', () => { if (!S.cam) redraw(); });

  root.NBDRoofCheck = Object.assign({ card, open, shoot, pick, walk, takeOver, _s: S }, api);
  if (root.ScriptLoader) root.ScriptLoader.load('css/roof-check-photos.css?v=1');
  if (root.CustomerPhotoHub) root.CustomerPhotoHub.refresh();
})(typeof window !== 'undefined' ? window : null);

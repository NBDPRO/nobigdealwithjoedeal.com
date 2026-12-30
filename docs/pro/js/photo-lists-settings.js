/**
 * photo-lists-settings.js: the company's own version of the six photo lists, and where to change them:
 * Settings > Company > Photo lists (flag jobPhotoLists, off; 2026-12-29, plan 4.4 and ADD-47).
 *
 * An edited list is one doc, companies/{companyId}/docFormats/photo-list-{list}: kind 'template', category
 * 'photoList', one block per shot. That place already fits (firestore.rules docFormatOk): everyone at the company
 * reads it, and the owner, a company_admin or a manager writes it, never a rep or a viewer. Template Builder leaves
 * the category out of its own list. No doc, or an archived one = the standard list (photo-lists-data.js). Nothing is
 * deleted: "Back to the standard list" archives the doc.
 *
 * An example picture is a small new JPEG drawn from one of the company's job photos and kept inside the list: no
 * location, no link back to the photo, no customer or job on it. None until someone picks one.
 *
 * A job that already started a list keeps the shots it started with (roof-check-photos.js saves them on the job).
 */
(function (root) {
  'use strict';
  if (!root || !root.document || root.NBDPhotoListStore || !root.NBDPhotoLists) return;
  var FLAG = 'jobPhotoLists';
  const W = root, doc = W.document, D = W.NBDPhotoLists, CATEGORY = 'photoList';
  const MAX_DOC = 900000, PIC_SIDE = 320, PIC_CHARS = 20000;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toast = (m, k) => { if (typeof W.showToast === 'function') W.showToast(m, k); };
  const on = () => !!(W.NBDFlags && W.NBDFlags.enabled(FLAG));
  const claims = () => W._userClaims || {}, uid = () => (W._user && W._user.uid) || '', tenant = () => String(claims().companyId || uid());
  /** The people firestore.rules docFormatWriter lets write: the solo owner, a company_admin or a manager. */
  const canEdit = () => { const r = claims().role || ''; return !!uid() && (r === 'company_admin' || r === 'manager' || (tenant() === uid() && ['viewer', 'sales_rep', 'member'].indexOf(r) === -1)); };
  const docId = (list) => 'photo-list-' + list.replace(/_/g, '-');
  const refOf = (list) => W.doc(W.db, 'companies', tenant(), 'docFormats', docId(list));

  // ── the company's lists ──────────────────────────────────────────────
  let docs = {}, state = 'idle', loading = null, forTenant = '';   // idle | ready | failed
  const own = (list) => { const d = docs[list]; return d && d.status !== 'archived' && d.shots.length ? d.shots : null; };
  const bare = (s) => { const o = Object.assign({}, s); delete o.pic; return o; };
  /** Read once. A read that found nothing only because there is no signal is not "no edits". */
  function load(force) {
    if (!on() || !uid() || !W.db || !W.getDocs) return Promise.resolve();
    if (forTenant !== tenant()) { docs = {}; state = 'idle'; loading = null; forTenant = tenant(); }
    if (loading && !force) return loading;
    loading = W.getDocs(W.query(W.collection(W.db, 'companies', tenant(), 'docFormats'), W.where('category', '==', CATEGORY))).then((snap) => {
      const got = {};
      snap.forEach((d) => { const l = D.LISTS.find((x) => docId(x.id) === d.id), v = d.data() || {}; if (l) got[l.id] = { shots: D.cleanShots(v.blocks, true), status: v.status, updatedAt: D.ms(v.updatedAt) }; });
      if (!Object.keys(got).length && snap.metadata && snap.metadata.fromCache) throw new Error('offline');
      docs = got; state = 'ready';
      W.dispatchEvent(new CustomEvent('nbd:photo-lists-loaded'));
    }).catch((e) => { console.warn('[photo-lists] not loaded:', e && (e.code || e.message)); if (state !== 'ready') state = 'failed'; loading = null; });
    return loading;
  }
  const store = {
    load, canEdit,
    ready: () => state === 'ready',
    /** The company's list as it is now, without pictures. */
    shots: (list) => (own(list) || []).map(bare).concat(own(list) ? [] : D.shotsOf(list)),
    /** The example for a shot, whichever version of the list a job is on. '' = none picked. */
    pic: (list, id) => ((own(list) || []).find((s) => s.id === id) || {}).pic || '',
  };
  async function write(list, shots, status) {
    const now = await W.getDoc(refOf(list)), there = now.exists(), was = docs[list];
    if (there && D.ms((now.data() || {}).updatedAt) !== ((was && was.updatedAt) || 0)) throw new Error('someone else changed this list. Reload the page to see it');
    const row = { v: 1, name: 'Photo list: ' + D.listOf(list).name, category: CATEGORY, look: {}, blocks: shots, status, updatedAt: W.serverTimestamp(), updatedBy: uid() };
    if (JSON.stringify(shots).length > MAX_DOC) throw new Error('the example pictures are too big together. Take one off');
    if (there) await W.updateDoc(refOf(list), row);
    else await W.setDoc(refOf(list), Object.assign(row, { kind: 'template', createdAt: W.serverTimestamp(), createdBy: uid() }));
    await load(true);
  }

  // ── an example picture ───────────────────────────────────────────────
  const http = (u) => (/^https:\/\//i.test(String(u || '')) ? String(u) : '');
  const smallOf = (p) => http(p && p.urls && (p.urls.med || p.urls.full)) || http(p && (p.thumbUrl || p.url));
  function picture(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';   // without it the canvas may not be read back
      img.onload = () => resolve(img); img.onerror = () => reject(new Error('the photo did not load'));
      img.src = src;
    });
  }
  /** A small new JPEG of the picture. Only the pixels are drawn, so nothing the file carried comes along. */
  async function exampleFrom(photo) {
    const url = smallOf(photo);
    if (!url) throw new Error('that photo is not ready yet');
    let img;
    // Its own address, so the copy the page already shows (loaded without cross-origin) is not reused.
    try { img = await picture(url + (url.indexOf('?') === -1 ? '?' : '&') + 'example=1'); }
    catch (e) {
      const at = /\/o\/([^?]+)/.exec(url), signed = at && W.NBDSignedUrl ? await W.NBDSignedUrl.get(decodeURIComponent(at[1])) : '';
      if (!signed) throw e;
      img = await picture(signed);
    }
    const k = Math.min(1, PIC_SIDE / Math.max(img.width, img.height)), c = doc.createElement('canvas');
    c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k));
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    const made = [0.7, 0.5, 0.35, 0.2].map((q) => () => c.toDataURL('image/jpeg', q));
    for (const make of made) { const pic = make(); if (pic.length <= PIC_CHARS && D.cleanShots([{ id: 'x', label: 'x', pic }], true)[0].pic) return pic; }
    throw new Error('that photo is too detailed for a small example. Pick another');
  }

  // ── the editor ───────────────────────────────────────────────────────
  const E = { list: 'roof', shots: [], dirty: false, busy: false, forShot: '', find: '', job: '' };
  let panel = null;
  const start = (list) => { E.list = list; E.shots = D.cleanShots(own(list) || D.shotsOf(list), true); E.dirty = false; E.forShot = ''; E.job = ''; E.find = ''; };
  const btn = (act, words, x) => '<button type="button" class="btn ' + ((x && x.cls) || 'btn-ghost') + '" data-pl="' + act + '"' + (x && x.label ? ' aria-label="' + esc(x.label) + '"' : '') + (E.busy || (x && x.off) ? ' disabled' : '') + '>' + words + '</button>';
  function pickerHtml(s) {
    const leads = (W._leads || []).filter((l) => l && l.id && l.deleted !== true), words = E.find.toLowerCase().split(/\s+/).filter(Boolean);
    const nameOf = (l) => [l.firstName, l.lastName].filter(Boolean).join(' ') || String(l.address || '').split(',')[0] || 'Job';
    let body;
    if (E.job) {
      const photos = ((W._photoCache || {})[E.job] || []).filter((p) => p && p.deleted !== true && smallOf(p)), wait = W.NBDPhotoCache && !W.NBDPhotoCache.isLoaded(E.job);
      body = '<div class="pl-row-b">' + btn('job-off', 'Another job') + '</div>' + (wait ? '<p class="pl-note">Loading photos…</p>' : photos.length ? '<div class="pl-pics">' + photos.slice(0, 60).map((p) => '<button type="button" class="pl-pic" data-pl="use" data-pl-id="' + esc(p.id) + '" aria-label="Use this photo"' + (E.busy ? ' disabled' : '') + '><img loading="lazy" src="' + esc(http(p.thumbUrl) || smallOf(p)) + '" alt=""></button>').join('') + '</div>' : '<p class="pl-note">No photos on this job.</p>');
    } else {
      const hit = leads.filter((l) => { const t = (nameOf(l) + ' ' + (l.address || '')).toLowerCase(); return words.every((w) => t.indexOf(w) !== -1); });
      body = '<label class="pl-find">Find a job<input type="search" data-pl-in="find" value="' + esc(E.find) + '" autocomplete="off"></label><div class="pl-row-b pl-jobs">' + hit.slice(0, 8).map((l) => '<button type="button" class="btn btn-ghost" data-pl="job" data-pl-id="' + esc(l.id) + '">' + esc(nameOf(l)) + '</button>').join('') + '</div>' + (hit.length ? '' : '<p class="pl-note">No job matches.</p>');
    }
    return '<div class="pl-picker"><b>Example for ' + esc(s.label) + '</b><p class="pl-note">Everyone at your company sees it. Pick one with no face, name, plate or house number in it. A small copy is saved, without where it was taken.</p>' + body + '<div class="pl-row-b">' + btn('picker-off', 'Close') + '</div></div>';
  }
  function shotHtml(s, i) {
    return '<li class="pl-shot" data-pl-shot="' + esc(s.id) + '"><div class="pl-shot-t">' + (s.pic ? '<img class="pl-ex" src="' + esc(s.pic) + '" alt="Example">' : '')
      + '<div class="pl-words"><label>Shot<input type="text" data-pl-in="label" maxlength="' + D.MAX.label + '" value="' + esc(s.label) + '"></label><label>Tip<input type="text" data-pl-in="tip" maxlength="' + D.MAX.tip + '" value="' + esc(s.tip) + '"></label></div></div>'
      + '<div class="pl-row-b"><label class="pl-must"><input type="checkbox" data-pl-in="must"' + (s.must ? ' checked' : '') + '> Must have</label>'
      + btn('up', '↑', { label: 'Move ' + s.label + ' up', off: i === 0 }) + btn('down', '↓', { label: 'Move ' + s.label + ' down', off: i === E.shots.length - 1 })
      + btn('example', s.pic ? 'Change example' : 'Pick an example', { label: 'Example photo for ' + s.label }) + (s.pic ? btn('example-off', 'Take example off') : '')
      + btn('remove', 'Remove', { label: 'Remove ' + s.label, off: E.shots.length === 1 }) + '</div>' + (E.forShot === s.id ? pickerHtml(s) : '') + '</li>';
  }
  function bodyHtml() {
    if (state !== 'ready') return '<p class="pl-note">' + (state === 'failed' ? 'Your photo lists did not load. Check the connection.' : 'Loading your photo lists…') + '</p>' + (state === 'failed' ? btn('reload', 'Try again') : '');
    let group = null;
    const rows = E.shots.map((s, i) => { const h = s.group === group ? '' : (group === null ? '' : '</ul>') + '<h4 class="pl-h">' + esc(s.group) + '</h4><ul class="pl-list">'; group = s.group; return h + shotHtml(s, i); }).join('') + '</ul>';
    return '<div class="rc-lists" role="group" aria-label="Photo list">' + D.LISTS.map((l) => '<button type="button" class="rc-chip" data-pl="list" data-pl-id="' + l.id + '" aria-pressed="' + (l.id === E.list) + '">' + esc(l.name) + '</button>').join('') + '</div>'
      + '<p class="pl-note">' + (own(E.list) ? 'This is your own version.' : 'This is the standard list.') + ' Jobs that already started this list keep the one they started with.</p>' + rows
      + '<div class="pl-row-b pl-add"><label>New shot<input type="text" data-pl-in="new" maxlength="' + D.MAX.label + '" autocomplete="off"></label>' + btn('add', 'Add shot', { off: E.shots.length >= D.MAX.shots }) + '</div>'
      + '<div class="pl-row-b">' + btn('save', 'Save list', { cls: 'btn-orange', off: !E.dirty }) + (E.dirty ? btn('undo', 'Undo changes') : '') + (own(E.list) ? btn('standard', 'Back to the standard list') : '') + '</div>';
  }
  function render() {
    const host = doc.getElementById('stab-panel-company');
    if (!host || !on() || !canEdit()) { if (panel && panel.parentNode) panel.parentNode.removeChild(panel); panel = null; return; }
    if (!panel || panel.parentNode !== host) {
      panel = doc.createElement('div');
      panel.className = 'panel mb-md pl-panel';
      panel.innerHTML = '<div class="panel-hdr"><div><div class="panel-label">What your team shoots on each kind of job</div><div class="panel-title">Photo lists</div></div></div><div class="panel-body"></div>';
      host.appendChild(panel);
      panel.addEventListener('click', onClick);
      panel.addEventListener('input', onType);
      load();
    }
    if (state === 'ready' && !E.shots.length) start(E.list);
    const box = panel.querySelector('.panel-body'), was = doc.activeElement, held = was && was.getAttribute && box.contains(was) ? [was.closest('[data-pl-shot]'), was.getAttribute('data-pl-in'), was.getAttribute('data-pl'), was.selectionStart] : null;
    const shot = held && held[0] ? held[0].getAttribute('data-pl-shot') : '', typed = (box.querySelector('[data-pl-in="new"]') || {}).value || '';
    box.innerHTML = bodyHtml();
    if (typed && box.querySelector('[data-pl-in="new"]')) box.querySelector('[data-pl-in="new"]').value = typed;
    if (!held) return;
    const scope = (shot && box.querySelector('[data-pl-shot="' + shot + '"]')) || box, back = held[1] ? scope.querySelector('[data-pl-in="' + held[1] + '"]') : held[2] ? scope.querySelector('[data-pl="' + held[2] + '"]') : null;
    if (back) { back.focus({ preventScroll: true }); if (held[1] && back.setSelectionRange && held[3] != null) { try { back.setSelectionRange(held[3], held[3]); } catch (e) { /* not a text box */ } } }
  }
  const shotAt = (t) => { const r = t.closest('[data-pl-shot]'); return r ? E.shots.findIndex((s) => s.id === r.getAttribute('data-pl-shot')) : -1; };
  function onType(ev) {
    const t = ev.target, what = t.getAttribute && t.getAttribute('data-pl-in'), i = what ? shotAt(t) : -1;
    if (what === 'find') { E.find = t.value; render(); return; }
    if (i === -1 || what === 'new') return;
    E.shots[i][what] = what === 'must' ? t.checked === true : t.value;
    if (!E.dirty) { E.dirty = true; render(); }
  }
  async function run(work, said) {
    if (E.busy || !canEdit()) return;
    E.busy = true; render();
    try { await work(); if (said) toast(said, 'success'); } catch (e) { toast('Not saved: ' + ((e && e.message) || 'try again'), 'error'); }
    E.busy = false; render();
  }
  async function onClick(ev) {
    const t = ev.target.closest('[data-pl]');
    if (!t || E.busy) return;
    const act = t.getAttribute('data-pl'), id = t.getAttribute('data-pl-id'), i = shotAt(t), s = E.shots[i];
    const ask = W.nbdConfirm || ((m) => Promise.resolve(W.confirm(m)));
    if (act === 'reload') { load(true).then(render); return; }
    if (act === 'list') { if (id === E.list || (E.dirty && !(await ask('Leave this list without saving your changes?')))) return; start(id); }
    else if (act === 'undo') start(E.list);
    else if (act === 'up' || act === 'down') { E.shots = D.moveShot(E.shots, i, act === 'up' ? -1 : 1); E.dirty = true; }
    else if (act === 'remove') { E.shots = E.shots.filter((x) => x !== s); E.dirty = true; }
    else if (act === 'add') {
      const box = panel.querySelector('[data-pl-in="new"]'), more = D.addShot(E.shots, box.value);
      if (more === E.shots) { toast('Type a name for the shot.', 'warning'); return; }
      E.shots = more; E.dirty = true; box.value = '';
    }
    else if (act === 'example') { E.forShot = E.forShot === s.id ? '' : s.id; E.job = ''; E.find = ''; }
    else if (act === 'example-off') { delete s.pic; E.dirty = true; }
    else if (act === 'picker-off') E.forShot = '';
    else if (act === 'job-off') E.job = '';
    else if (act === 'job') { E.job = id; if (W.NBDPhotoCache) W.NBDPhotoCache.ensure([id]).then(render); }
    else if (act === 'use') {
      const photo = ((W._photoCache || {})[E.job] || []).find((p) => p && p.id === id);
      await run(async () => { s.pic = await exampleFrom(photo); E.dirty = true; E.forShot = ''; });
      return;
    }
    else if (act === 'save') {
      const shots = D.cleanShots(E.shots, true);
      if (shots.length !== E.shots.length) { toast('Every shot needs a name.', 'warning'); return; }
      await run(async () => { await write(E.list, shots, 'active'); start(E.list); }, 'Photo list saved');
      return;
    }
    else if (act === 'standard') {
      if (!(await ask('Go back to the standard list? New jobs get it. Your version is kept but not used.'))) return;
      await run(async () => { await write(E.list, D.cleanShots(own(E.list), true), 'archived'); start(E.list); }, 'Back to the standard list');
      return;
    }
    render();
  }

  function hook() {
    const prev = W.switchSettingsTab;
    if (typeof prev !== 'function' || prev.__photoLists) return;
    const wrapped = function () { const out = prev.apply(this, arguments); try { render(); } catch (e) { console.warn('[photo-lists]', e && e.message); } return out; };
    Object.keys(prev).forEach((k) => { try { wrapped[k] = prev[k]; } catch (_) { /* read-only flag */ } });
    wrapped.__photoLists = true;
    W.switchSettingsTab = wrapped;
  }
  W.NBDPhotoListStore = Object.assign(store, { _render: render, _exampleFrom: exampleFrom });
  W.addEventListener('nbd:photo-lists-loaded', () => { if (panel) { if (!E.dirty) start(E.list); render(); } });
  W.addEventListener('nbd:flags-loaded', () => { hook(); render(); });
  hook();
  render();
})(typeof window !== 'undefined' ? window : null);

/**
 * job-templates-shared.js — the company's own job templates (J-060, 2026-12-25).
 *
 * Joe: "Only the owner" edits a shared template; everyone in the company uses it.
 *
 *   companies/{companyId}/jobTemplates/{templateId}
 *     { id, tpl, prev, version, updatedAt, updatedBy }
 *       tpl      what the team uses now, or null when it is not shared
 *       prev     what they used before the last change (Undo swaps the two)
 *
 * The owner's own copy (users/{uid}/jobTemplates, job-templates.js) is the draft:
 * nobody else sees it until Share. Sharing moves it here and lets go of the copy.
 * job-templates.js list() is the one place the two meet: for the owner a draft
 * wins over the shared version, for everyone else the shared version wins.
 *
 * No cost ever lands here: costs stay in catalogCosts/{companyId}, keyed by the
 * same template id, so a template keeps its costs when it is shared. Saved and
 * signed estimates keep the lines and prices they were saved with
 * (estimate-v2-ui.js), whatever is shared, changed or undone later.
 *
 * firestore.rules is the boundary (owner writes, the company reads); isOwner()
 * only decides which buttons show. Loads before job-templates.js.
 * Guard: tests/company-templates-2026-12-25.test.js.
 */
(function () {
  'use strict';
  const W = typeof window !== 'undefined' ? window : null;
  if (!W || W.NBDSharedTemplates) return;

  const KEY = 'nbd_company_job_templates_v1';   // nbd_* is cleared at sign-out
  const REFRESH_MS = 2 * 60 * 1000;
  let S = { cid: '', owner: false, docs: {} };
  let checkedAt = 0, pulling = null, misses = 0;

  try {
    const saved = JSON.parse(W.localStorage.getItem(KEY) || 'null');
    if (saved && saved.cid && saved.docs && typeof saved.docs === 'object') S = { cid: String(saved.cid), owner: saved.owner === true, docs: saved.docs };
  } catch (e) { /* no storage: the pull fills it in */ }
  function persist() { try { W.localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { /* this session only */ } }

  const uid = () => (W._user && W._user.uid) || '';
  const docOf = (id) => (Object.prototype.hasOwnProperty.call(S.docs, id) ? S.docs[id] : null);
  const ref = (cid, id) => W.doc(W._db || W.db, 'companies', cid, 'jobTemplates', id);

  /** A template as it may be shared: detached, no cost, no usage counts, no undefined. */
  function clean(tpl) {
    const t = JSON.parse(JSON.stringify(tpl));
    delete t.useCount; delete t.lastUsedAt; delete t.deletedAt;
    (Array.isArray(t.items) ? t.items : []).forEach((i) => { if (i && i.custom) { delete i.custom.materialCost; delete i.custom.laborCost; } });
    return t;
  }

  async function companyKey() {
    if (typeof W._resolveCompanyKey === 'function') return (await W._resolveCompanyKey()) || '';
    return (W._userClaims && W._userClaims.companyId) || uid();
  }
  /** The uid the company names as its owner, or the uid it is keyed by. Same test as the rule. */
  async function ownerOf(cid) {
    let named = '';
    try { const s = await W.getDoc(W.doc(W._db || W.db, 'companies', cid)); named = s && s.exists() ? String((s.data() || {}).ownerId || '') : ''; } catch (e) { /* no company doc */ }
    const viewer = String((W._userClaims || {}).role || '').toLowerCase() === 'viewer';
    return !!uid() && !viewer && (named || cid) === uid();
  }

  /** No answer from the server: ask again soon, three times, not in two minutes. */
  function again() {
    if (misses >= 3) { misses = 0; return; }
    misses++;
    W.setTimeout(() => refresh(true), misses * 4000);
  }

  /** Pull the company's templates. Resolves true when something changed. */
  function refresh(force) {
    if (pulling) return pulling;
    if (!force && Date.now() - checkedAt < REFRESH_MS) return Promise.resolve(false);
    if (!(W._db || W.db) || !uid() || typeof W.getDocs !== 'function' || typeof W.collection !== 'function') return Promise.resolve(false);
    checkedAt = Date.now();
    pulling = (async () => {
      const cid = await companyKey();
      if (!cid) { again(); return false; }
      const snap = await W.getDocs(W.collection(W._db || W.db, 'companies', cid, 'jobTemplates'));
      const docs = {}, fromDevice = !!(snap.metadata && snap.metadata.fromCache);
      snap.forEach((d) => {
        const x = d.data() || {};
        docs[d.id] = { tpl: x.tpl || null, prev: x.prev || null, version: Number(x.version) || 0 };
      });
      if (fromDevice) again(); else misses = 0;
      if (fromDevice && !Object.keys(docs).length) return false;   // no connection yet, not "none shared"
      const next = { cid, owner: await ownerOf(cid), docs };
      const changed = JSON.stringify(next) !== JSON.stringify(S);
      S = next; persist();
      if (changed) repaint();
      return changed;
    })().catch((e) => { console.warn('[SharedTemplates] not loaded:', (e && e.message) || e); again(); return false; })
      .then((r) => { pulling = null; return r; });
    return pulling;
  }
  function repaint() {
    try { if (W.JobTemplates) W.JobTemplates.registerAllCustomItems(); } catch (e) { /* the bridge is best-effort */ }
    try { const ui = W.JobTemplatesUI; if (ui) { if (ui.clearBandCache) ui.clearBandCache(); ui.reRender({ background: true }); } } catch (e) { /* the library may not be open */ }
  }

  /** What the team uses now for this id, or null. */
  const get = (id) => { const d = docOf(id); return d ? d.tpl : null; };
  const all = () => Object.keys(S.docs).map(get).filter(Boolean);
  const isOwner = () => S.owner === true;
  /** Nobody but the owner edits a template that is shared. */
  const canEdit = (id) => isOwner() || !get(id);
  const canUndo = (id) => { const d = docOf(id); return isOwner() && !!d && d.version > 0 && !!(d.tpl || d.prev); };

  /** Write the next version, only if nobody else changed it since this screen read it. */
  async function put(id, tpl, prev) {
    if (!isOwner()) throw new Error('Only the company owner can change a shared template.');
    if (!S.cid) throw new Error('Your company is still loading. Try again in a moment.');
    const at = ref(S.cid, id), was = docOf(id), snap = await W.getDoc(at);
    const live = snap && snap.exists() ? Number((snap.data() || {}).version) || 0 : 0;
    if (live !== (was ? was.version : 0)) {
      await refresh(true);
      throw new Error('This template was changed on another device. It is up to date now, so check it and try again.');
    }
    const data = { id, tpl, prev, version: live + 1, updatedAt: W.serverTimestamp(), updatedBy: uid() };
    await W.setDoc(at, data);
    S.docs[id] = { tpl, prev, version: live + 1 }; persist();
  }

  /** Share the owner's copy with the company, and let go of the copy. */
  async function share(id) {
    const JT = W.JobTemplates, mine = JT && JT.mine(id);
    if (!mine) throw new Error('There is nothing new to share on this template.');
    await put(id, clean(mine), get(id));
    JT.remove(id);
    repaint();
  }
  /** Back to what the team used before the last change. Undo again returns it. */
  async function undo(id) {
    const d = docOf(id);
    if (!canUndo(id)) throw new Error('There is no earlier version of this template.');
    await swap(id, d.tpl, d.prev);
  }
  /** Take it away from the team. The owner keeps it as their own copy. */
  async function stop(id) { await swap(id, get(id), null); }
  async function swap(id, from, to) {
    const JT = W.JobTemplates;
    await put(id, to, from);
    if (!to && from && JT && !JT.mine(id)) JT.saveCustom(from);   // never lose the owner's work
    else if (to && JT && sameWork(JT.mine(id), to)) JT.remove(id);  // undoing a stop: the kept copy is the shared one again
    repaint();
  }
  function sameWork(a, b) {
    const f = (t) => { const c = clean(t); ['updatedAt', 'createdAt', 'custom', 'basedOn'].forEach((k) => delete c[k]); return JSON.stringify(Object.keys(c).sort().map((k) => [k, c[k]])); };
    return !!a && !!b && f(a) === f(b);
  }

  W.NBDSharedTemplates = { KEY, refresh, get, all, isOwner, canEdit, canUndo, share, undo, stop, clean };
})();

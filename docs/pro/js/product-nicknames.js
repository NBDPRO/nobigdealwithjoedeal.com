/**
 * product-nicknames.js: a company's own words for a product, so search finds it (flag supplierBillCheck, off
 * unless it is switched on; 2026-12-29).
 *
 * "starter" typed in a search finds the starter strip the company gave that nickname. It works in the Product
 * Library (both views) and in the estimate builder's line search, where it comes first. A nickname only helps
 * search: it changes no name, price, estimate or paper, and it is never printed.
 *
 * Saved: companies/{tenant}/settings/productNicknames { names: { target: [nickname] } }, where target is
 * "p:" and a Product Library id or "c:" and an estimate line's code. The company reads it; the owner, an admin
 * or a manager writes it (firestore.rules). No nickname ships in the code.
 *
 * Loaded by product-library.js, in the estimate files, only with the flag on. The top half is pure and
 * require()-able: tests/supplier-bills-2026-12-29.test.js.
 */
(function (root) {
  'use strict';

  var FLAG = 'supplierBillCheck';
  const MAX = 500, MAX_EACH = 8;
  const tidy = (v) => String(v === null || v === undefined ? '' : v).toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 40);

  /** The targets whose nickname has what was typed in it (two letters or more). */
  function targetsFor(names, q) {
    const t = tidy(q);
    if (t.length < 2) return [];
    return Object.keys(names || {}).filter((k) => (names[k] || []).some((n) => tidy(n).indexOf(t) !== -1));
  }
  /** names with one nickname more → { ok, names } or { ok: false, message }. */
  function add(names, target, nickname) {
    const n = tidy(nickname), now = Object.assign({}, names), mine = (now[target] || []).slice();
    if (n.length < 2) return { ok: false, message: 'Type a nickname of two letters or more.' };
    if (!/^[pc]:.+/.test(String(target || ''))) return { ok: false, message: 'Pick the product it is for.' };
    if (mine.indexOf(n) === -1) mine.push(n);
    if (mine.length > MAX_EACH) return { ok: false, message: 'A product holds up to ' + MAX_EACH + ' nicknames.' };
    now[target] = mine;
    if (Object.keys(now).length > MAX) return { ok: false, message: 'The list is full.' };
    return { ok: true, names: now };
  }
  function drop(names, target, nickname) {
    const now = Object.assign({}, names), left = (now[target] || []).filter((n) => n !== nickname);
    if (left.length) now[target] = left; else delete now[target];
    return now;
  }
  /** Lines the nickname points at, ahead of what the search found by itself. `all` is every line that may be picked. */
  function withHits(found, all, hits) {
    const first = (all || []).filter((i) => i && hits.indexOf('c:' + i.code) !== -1);
    return first.length ? first.concat((found || []).filter((i) => first.indexOf(i) === -1)) : found;
  }

  const api = { FLAG, targetsFor, add, drop, withHits };
  if (typeof module === 'object' && module.exports) module.exports = api;
  const doc = root && root.document;
  if (!doc || root.NBDProductNicknames) return;

  const $ = (id) => doc.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const on = () => !!(root.NBDFlags && typeof root.NBDFlags.enabled === 'function' && root.NBDFlags.enabled(FLAG));
  const claims = () => root._userClaims || {};
  const uid = () => (root._user && root._user.uid) || null;
  const tenant = () => claims().companyId || uid();
  const canEdit = () => on() && !!uid() && (['company_admin', 'manager'].indexOf(claims().role) !== -1 || (tenant() === uid() && claims().role !== 'viewer'));
  const S = { names: {}, for: '', q: '', nick: '', target: '', said: '', busy: false };
  const ref = () => root.doc(root.db, 'companies', tenant(), 'settings', 'productNicknames');

  async function load() {
    if (!on() || !root.db || !root.getDoc || !tenant() || S.for === tenant()) return;
    const t = tenant();
    try { const s = await root.getDoc(ref()); if (t !== tenant()) return; S.names = (s.exists() && s.data().names) || {}; S.for = t; } catch (e) { console.warn('[product-nicknames] not loaded', e && e.code); }
  }
  const names = () => (on() && S.for === tenant() ? S.names : {});
  /** Does this Product Library product answer to what was typed? (product-library.js) */
  const hit = (id, q) => targetsFor(names(), q).indexOf('p:' + id) !== -1;

  /** The two searches that live in files of their own: the estimate lines and the catalog view. */
  function hook() {
    const C = root.NBD_XACT_CATALOG, P = root.NBDProductCatalogLogic;
    if (C && typeof C.picks === 'function' && !C.__nicknames) {
      C.__nicknames = true;
      const picks = C.picks;
      C.picks = function (q, forBuilder, pkg) {
        const found = picks.call(this, q, forBuilder, pkg), hits = String(q || '').trim() ? targetsFor(names(), q) : [];
        return hits.length ? withHits(found, picks.call(this, '', forBuilder), hits.map((h) => (h.indexOf('c:') === 0 && C.lineFor ? 'c:' + C.lineFor(h.slice(2)) : h))) : found;
      };
      C.search = (q) => C.picks(q);
    }
    if (P && typeof P.search === 'function' && !P.__nicknames) {
      P.__nicknames = true;
      const search = P.search;
      P.search = function (rows, q) {
        const found = search.call(this, rows, q), hits = String(q || '').trim() ? targetsFor(names(), q) : [];
        const mine = hits.length ? (rows || []).filter((r) => hits.indexOf('p:' + r.id) !== -1) : [];
        return mine.length ? mine.map((row) => ({ row, score: 650 })).concat(found.filter((x) => mine.indexOf(x.row) === -1)) : found;
      };
    }
  }

  // ═══ the dialog ══════════════════════════════════════════════════════
  const buttonHtml = () => (canEdit() ? '<button type="button" class="btn btn-ghost" data-pn-act="open" title="Your own words for a product, so search finds it">Nicknames</button>' : '');
  const products = () => (root._productLib && root._productLib.getProducts ? root._productLib.getProducts() : []);
  function nameOf(target) {
    const id = target.slice(2);
    if (target[0] === 'p') { const p = products().find((x) => String(x.id) === id); return p ? p.name : id; }
    const C = root.NBD_XACT_CATALOG, i = C && C.byCode && C.byCode[id];
    return (i ? i.name : id) + ' (estimate line)';
  }
  function choices() {
    const q = tidy(S.q);
    if (q.length < 2) return [];
    const has = (list) => list.some((x) => String(x || '').toLowerCase().indexOf(q) !== -1), C = root.NBD_XACT_CATALOG;
    return products().filter((p) => has([p.name, p.manufacturer].concat(p.tags || []))).map((p) => 'p:' + p.id).concat(C && C.picks ? C.picks(S.q, true).map((i) => 'c:' + i.code) : []).slice(0, 40);
  }
  function paint() {
    const back = $('pnBack');
    if (!back) return;
    const at = doc.activeElement, name = at && back.contains(at) ? at.getAttribute('data-pn') : '', list = choices(), keys = Object.keys(names()).sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
    if (list.indexOf(S.target) === -1) S.target = list[0] || '';
    const btn = (act, label, cls, extra) => '<button type="button" class="btn ' + (cls || 'btn-ghost') + '" data-pn-act="' + act + '"' + (extra || '') + (S.busy ? ' disabled' : '') + '>' + label + '</button>';
    back.innerHTML = '<div class="srb-sheet" role="dialog" aria-modal="true" aria-labelledby="pnTitle"><div class="srb-row srb-top"><h2 class="srb-title" id="pnTitle">Product nicknames</h2>' + btn('close', 'Close') + '</div>'
      + '<p class="srb-muted">Your own word for a product. Type it in a search and that product comes up. It changes no name or price, and it is never printed.</p>'
      + '<div class="srb-row"><label class="srb-field">Nickname<input data-pn="nick" type="text" maxlength="40" autocomplete="off" value="' + esc(S.nick) + '"></label><label class="srb-field">Find the product<input data-pn="q" type="search" autocomplete="off" value="' + esc(S.q) + '"></label>'
      + '<label class="srb-field srb-field-wide">It is for<select data-pn="target">' + (list.length ? list.map((k) => '<option value="' + esc(k) + '"' + (k === S.target ? ' selected' : '') + '>' + esc(nameOf(k)) + '</option>').join('') : '<option value="">' + (tidy(S.q).length < 2 ? 'Find the product first' : 'Nothing matches') + '</option>') + '</select></label>' + btn('add', 'Add nickname', 'btn-orange') + '</div>'
      + '<div class="srb-msg" aria-live="polite">' + esc(S.said) + '</div>'
      + (keys.length ? keys.map((k) => '<div class="srb-card"><b>' + esc(nameOf(k)) + '</b><div class="srb-row">' + names()[k].map((n) => btn('drop', esc(n) + ' ✕', '', ' data-pn-target="' + esc(k) + '" data-pn-nick="' + esc(n) + '" aria-label="Remove the nickname ' + esc(n) + '"')).join('') + '</div></div>').join('') : '<p class="srb-muted">No nicknames yet.</p>') + '</div>';
    if (name) { const again = back.querySelector('[data-pn="' + name + '"]'); if (again) { again.focus(); if (again.setSelectionRange && again.type !== 'select-one') again.setSelectionRange(again.value.length, again.value.length); } }
  }
  /** Change the newest copy, so two people adding at once both keep theirs. */
  async function save(work) {
    const s = await root.getDoc(ref()), r = work((s.exists() && s.data().names) || {});
    if (!r.ok) return r.message;
    await root.setDoc(ref(), { names: r.names, updatedAt: typeof root.serverTimestamp === 'function' ? root.serverTimestamp() : new Date(), updatedBy: uid() });
    S.names = r.names; S.for = tenant();
    return '';
  }
  function close() { const b = $('pnBack'); if (b) b.remove(); }
  const ACTS = {
    async open() {
      await load();
      if (!$('pnBack')) { const b = doc.createElement('div'); b.id = 'pnBack'; b.className = 'srb-back'; doc.body.appendChild(b); }
      Object.assign(S, { nick: '', q: '', target: '' });
    },
    close,
    async add() { const said = await save((n) => add(n, S.target, S.nick)); if (!said) { S.nick = ''; S.q = ''; } return said; },
    drop: (t) => save((n) => ({ ok: true, names: drop(n, t.dataset.pnTarget, t.dataset.pnNick) })),
  };
  doc.addEventListener('click', async (ev) => {
    const t = ev.target && ev.target.closest && ev.target.closest('[data-pn-act]');
    if (!t || !ACTS[t.dataset.pnAct]) { if (ev.target && ev.target.id === 'pnBack') close(); return; }
    if (S.busy || !canEdit()) return;
    S.busy = true; S.said = '';
    let said = '';
    try { said = (await ACTS[t.dataset.pnAct](t)) || ''; } catch (e) { said = 'Not saved: ' + ((e && e.message) || 'try again') + '.'; }
    S.busy = false; S.said = said; paint();
  });
  doc.addEventListener('input', (ev) => {
    const k = ev.target && ev.target.dataset && ev.target.dataset.pn;
    if (!k) return;
    S[k] = ev.target.value;
    if (k === 'q') paint();
  });
  doc.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && $('pnBack')) close(); });

  root.NBDProductNicknames = Object.assign({ hit, hook, buttonHtml, reload: () => { S.for = ''; return load(); }, _s: S }, api);
  if (root.ScriptLoader) {
    root.ScriptLoader.load('/pro/css/supplier-bills.css?v=1');
    root.ScriptLoader.loadBundle('estimates').then(hook, () => {});   // this file arrives in the middle of that bundle
  }
  ['nbd:view-entered', 'nbd:flags-loaded', 'nbd:data-refreshed'].forEach((n) => root.addEventListener(n, () => { hook(); load(); }));
  hook(); load();
})(typeof window !== 'undefined' ? window : null);

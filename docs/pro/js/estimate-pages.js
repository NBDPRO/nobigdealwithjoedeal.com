/**
 * estimate-pages.js — "Your pages" in the estimate builder (2026-12-22, J-055,
 * flag templateBuilder, off by default).
 *
 * Lists the pages the company prints around its estimates, each with a tick to
 * leave it out this time, and tells the PDF render which ones to use. The list is
 * set up on /pro/template-builder; the server reads the pages themselves
 * (functions/estimate-pages.js). No price, total or signing step is touched here.
 *
 * Needs estimate-pages-core.js. Both are loaded by estimate-v2-ui.js, only when
 * the flag is on.
 */
(function () {
  'use strict';
  var C = window.NBDEstimatePagesCore;
  var pages = null, loading = null, skip = [], forLead = null, box = null, photoCount = 0;

  function on() { return !!(C && window.NBDFlags && typeof window.NBDFlags.enabled === 'function' && window.NBDFlags.enabled('templateBuilder')); }
  function companyId() { return (window._userClaims && window._userClaims.companyId) || (window._user && window._user.uid) || ''; }
  function load() {
    if (loading) return loading;
    if (!window.db || typeof window.getDoc !== 'function' || !companyId()) return Promise.resolve(null);
    loading = window.getDoc(window.doc(window.db, 'companies', companyId(), 'docFormats', C.DOC_ID)).then(function (s) {
      var d = s.exists() ? s.data() : null;
      pages = d && d.kind === C.KIND && d.status !== 'archived' ? C.sanitizePages(d.blocks) : null;
      return pages;
    }).catch(function (e) {
      loading = null;                                  // a dropped signal: ask again next time
      console.warn('[estimate-pages] could not read the page list', e && (e.code || e.message));
      return null;
    });
    return loading;
  }

  function draw() {
    if (!box) return;
    box.textContent = '';
    var shown = (pages || []).filter(function (p) { return p.on && p.type !== 'estimate'; });
    box.hidden = !shown.length;
    if (!shown.length) return;
    var head = document.createElement('div'); head.className = 'v2-section'; head.textContent = 'Your pages';
    var hint = document.createElement('p'); hint.className = 'v2-ownpages-hint';
    hint.textContent = 'These print with the Customer Total copy and the Single Quote. Untick one to leave it out this time.';
    box.appendChild(head); box.appendChild(hint);
    shown.forEach(function (p) {
      var none = p.type === 'photos' && !photoCount;
      var row = document.createElement('label'); row.className = 'v2-ownpages-row';
      var tick = document.createElement('input'); tick.type = 'checkbox';
      tick.checked = !none && skip.indexOf(p.id) === -1; tick.disabled = none;
      tick.addEventListener('change', function () { skip = skip.filter(function (x) { return x !== p.id; }); if (!tick.checked) skip.push(p.id); });
      var name = document.createElement('span');
      name.textContent = (p.type === 'cover' ? 'Cover' : p.title) + (none ? ' (tap photos above to add it)' : '');
      row.appendChild(tick); row.appendChild(name); box.appendChild(row);
    });
  }

  /** Draws the list into `host`. Called each time the photo picker redraws; a new customer starts with every page on. */
  function mount(host, o) {
    if (!host || !on()) return;
    box = host; photoCount = (o && o.photos && o.photos.length) || 0;
    var lead = (o && o.leadId) || '';
    if (lead !== forLead) { forLead = lead; skip = []; }
    draw();
    load().then(draw);
  }

  /** What the render is asked for: null = the plain estimate. */
  async function forRender(o) {
    if (!on()) return null;
    await load();
    var photos = (o && o.photos) || [], c = (o && o.customer) || {};
    if (!pages || !C.plan(pages, { skip: skip, photoCount: photos.length })) return null;
    var pick = {};
    ['firstName', 'lastName', 'name', 'address', 'city', 'phone', 'email'].forEach(function (k) { if (typeof c[k] === 'string') pick[k] = c[k].slice(0, 200); });
    return {
      skip: skip.slice(), customer: pick, userName: String((o && o.userName) || '').slice(0, 120), today: String((o && o.today) || '').slice(0, 60),
      photos: photos.slice(0, C.MAX.photos).map(function (p) { return { url: p.url }; })
    };
  }

  /** The server's reason, when it is one the rep can act on. */
  function why(e) {
    var m = e && /failed-precondition/.test(String(e.code || '')) ? String(e.message || '') : '';
    return (m || 'Your own pages couldn’t be added.') + ' This copy is the estimate without them.';
  }

  window.NBDEstimatePages = { mount: mount, forRender: forRender, why: why };
})();

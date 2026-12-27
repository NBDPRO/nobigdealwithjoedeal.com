/**
 * layouts/present.js — L17 "Kitchen-Table Presentation" (2026-12-27, J-078).
 *
 * The rep picks a saved estimate, looks it over, presses Start presenting and
 * turns the screen around. The homeowner sees photos of their house, the
 * packages with prices, what is included and what is due when, and can open
 * the signing page already made for that estimate.
 *
 * What the homeowner may see is decided in layouts/present-logic.js; this file
 * only runs the screen. While a homeowner has it (step 'show'):
 *   - <html class="pz-lock"> takes everything else in the page out of sight:
 *     the CRM behind it, messages that pop up, search, other layouts
 *     (css/layout-system.css, so it holds before this file has loaded)
 *   - the lock is remembered in this tab (sessionStorage nbd_presenting: ids
 *     only), so a reload comes back to the homeowner's screen and never to a
 *     list of customers; shape-preboot.js puts the lock on before first paint
 *     and layout-system.js applies no other layout until it is off
 *   - anything still loading or broken shows "One moment", naming nobody
 *   - the CRM's keyboard shortcuts are off, and leaving takes a press and hold
 *
 * NOTHING IS SENT OR SAVED: no estimate, customer, price or package changes.
 * The signing page is the estimate's own link; this screen never makes one.
 * A phone's own notifications can't be stopped from here, so the setup screen
 * says to turn on Do Not Disturb.
 */
(function (root) {
  'use strict';
  var W = root, doc = root && root.document;
  if (!doc) return;
  var K = W.NBDLayoutKit, E = W.LayoutEngine, L = W.NBDPresentLogic;
  if (!K || !E || !L) return;
  var esc = K.esc, html = doc.documentElement;
  var KEY = 'nbd_presenting', HOLD_MS = 1000, MAX_AGE = 12 * 3600000, STUCK_MS = 20000;
  var rootEl = null, mo = null, timer = null, painted = '', left = false, holdT = null, pressed = false, title = '', wake = null;
  var S = {};
  // step: cover (names nobody) | find | setup | show
  function reset() { S = { step: 'cover', menu: false, q: '', estId: '', off: {}, pick: '', ask: false, big: '', view: null, ready: false, bad: '', photos: null, since: Date.now(), saw: '' }; painted = ''; }
  reset();

  function uid() { return (W._user && W._user.uid) || ''; }
  function brand() { try { return typeof W._brand === 'function' ? W._brand() || {} : {}; } catch (e) { return {}; } }
  function phone() { var C = W.CloseBoard; try { return C && C.brandContact ? C.brandContact('phone') : ''; } catch (e) { return ''; } }
  function deps() { return { CB: W.CloseBoard, AT: W.NBDAcceptedTier, CER: W.NBDCustomerEstimateRows, DR: W.NBDDepositRule, RS: W.NBDRoofSystems, DP: W.NBDDealPacket }; }
  function estimate(id) { return (W._estimates || []).filter(function (e) { return e && String(e.id) === String(id); })[0] || null; }
  function lead(id) { return (W._leads || []).filter(function (l) { return l && String(l.id) === String(id); })[0] || null; }
  function deal(id) { var C = W.CloseBoard; try { return C && C.findOpenDealForEstimate ? C.findOpenDealForEstimate(id) : null; } catch (e) { return null; } }
  function build() {
    var e = estimate(S.estId), d = deps();
    if (!e) return null;
    return L.homeownerView({ est: e, lead: lead(e.leadId), photos: S.photos || (W._photoCache || {})[e.leadId], off: S.off, deal: deal(e.id), brand: brand(), phone: phone(), rep: W._user && W._user.displayName }, d);
  }

  // ── the lock ─────────────────────────────────────────────────────────
  function kept() { try { var k = JSON.parse(sessionStorage.getItem(KEY) || 'null'); return k && k.id && Date.now() - k.at < MAX_AGE ? k : null; } catch (e) { return null; } }
  function keep() { try { sessionStorage.setItem(KEY, JSON.stringify({ uid: uid(), id: S.estId, off: Object.keys(S.off).filter(function (k) { return S.off[k]; }), pick: S.pick, at: Date.now() })); } catch (e) { /* a reload lands on the cover instead */ } }
  function lock() {
    if (!title) title = doc.title;
    doc.title = L.company(brand()).name || 'Your estimate';
    html.classList.add('pz-lock');
    keep();
    if (!wake && W.navigator && W.navigator.wakeLock) W.navigator.wakeLock.request('screen').then(function (w) { if (S.step === 'show') wake = w; else w.release(); }, function () {});
  }
  function unlock() {
    html.classList.remove('pz-lock');
    try { sessionStorage.removeItem(KEY); } catch (e) { /* closed with the tab */ }
    if (title) { doc.title = title; title = ''; }
    if (wake) { try { wake.release(); } catch (e) { /* already let go */ } wake = null; }
  }

  // ── loading ──────────────────────────────────────────────────────────
  /** The estimate page's own code (its words, its links) and this customer's photos. */
  function load() {
    var id = S.estId, e = estimate(id), SL = W.ScriptLoader, P = W.NBDPhotoCache;
    if (!e) return;
    S.bad = '';
    var jobs = [Promise.resolve(W.CloseBoard && W.CloseBoard.homeownerCards ? null : SL && SL.loadBundle ? SL.loadBundle('closeboard') : null).then(function () {
      if (W.CloseBoard && W.CloseBoard.init) { try { W.CloseBoard.init(); } catch (x) { /* no link is offered */ } }
    })];
    if (e.leadId && P && P.ensure) jobs.push(Promise.resolve(P.ensure([e.leadId])).catch(function () {}));
    Promise.all(jobs).then(done, done);
    function done() {
      if (S.estId !== id) return;
      S.photos = (W._photoCache || {})[e.leadId] || [];
      S.ready = !!(W.CloseBoard && W.CloseBoard.homeownerCards);
      if (!S.ready) S.bad = 'It couldn’t load. Check your signal and try again.';
      if (S.step === 'show' && !S.view) S.view = build();
      render();
    }
  }
  function choose(id) { S.step = 'setup'; S.estId = String(id); S.off = {}; S.pick = ''; S.view = null; S.ready = false; S.photos = null; S.menu = false; if (rootEl) rootEl.scrollTop = 0; load(); render(); }
  function start() {
    var v = build();
    if (!v) { S.bad = 'This estimate can’t be shown yet. Try again in a moment.'; render(); return; }
    S.view = v; S.pick = S.pick || v.pick; S.step = 'show'; S.ask = false; S.big = '';
    lock(); render(); rootEl.scrollTop = 0; rootEl.focus({ preventScroll: true });
  }
  function leave() {
    var c = S.view && S.view.cards.filter(function (x) { return x.id === S.pick; })[0];
    S.saw = c ? c.label + ', ' + L.money(c.cents) : '';
    S.step = S.estId && estimate(S.estId) ? 'setup' : 'cover'; S.view = null; S.ask = false; S.big = '';
    unlock();
    if (left) { teardown(); E.refresh(); return; }
    if (S.step === 'setup') load();
    render(); rootEl.scrollTop = 0;
    if (E.refresh) E.refresh();   // a layout change that waited for this
  }

  // ── the rep's own screens ────────────────────────────────────────────
  function bar(extra) {
    return '<div class="pz-top">' + L.brandHtml(L.company(brand())) + '<div class="pz-tools">' + (extra || '') + '<button type="button" class="pz-btn" data-pz="menu" aria-expanded="' + S.menu + '">Menu</button></div>' + (S.menu ? '<div class="pz-sheet" role="menu">' + K.menuItems('pz') + '</div>' : '') + '</div>';
  }
  function cover() {
    return '<div class="pz-rep pz-cover">' + bar() + '<div class="pz-mid"><h1 class="pz-who">Kitchen-Table Presentation</h1><p class="pz-lead">Pick an estimate, look it over, then turn the screen around. Customers’ names stay hidden until you search.</p><button type="button" class="pz-btn pz-go" data-pz="find">Choose an estimate</button></div></div>';
  }
  function results() {
    if (S.q.replace(/\s/g, '').length < 2) return '<p class="pz-fine">Type at least two letters of a name or address.</p>';
    if (!Array.isArray(W._estimates) || W._leadsLoaded !== true) return '<p class="pz-fine" role="status">Your estimates are still loading.</p>';
    var list = L.search(S.q, W._estimates, W._leads, deps());
    if (!list.length) return '<p class="pz-fine" role="status">No open estimate matches. Signed ones, and ones with no price, aren’t listed.</p>';
    return list.map(function (e) {
      var l = lead(e.leadId) || {}, n = Object.keys(L.prices(e, deps())).length, nm = [l.firstName, l.lastName].filter(Boolean).join(' ') || e.owner || 'No name';
      return '<button type="button" class="pz-hit" data-pz="choose" data-id="' + esc(e.id) + '"><b>' + esc(nm) + '</b><span>' + esc(e.addr || e.address || l.address || '') + '</span><span>' + (n === 1 ? '1 price' : n + ' packages') + '</span></button>';
    }).join('');
  }
  function find() {
    return '<div class="pz-rep">' + bar('<button type="button" class="pz-btn" data-pz="cover">Back</button>') + '<label class="pz-lab" for="pzFind">Whose estimate?</label><input id="pzFind" class="pz-in" type="search" autocomplete="off" placeholder="Name or address" value="' + esc(S.q) + '"><div class="pz-hits" id="pzHits">' + results() + '</div></div>';
  }
  function setup() {
    var e = estimate(S.estId), d = deps(), v = S.ready ? build() : null, l = e && lead(e.leadId), ph = e ? L.photosFor(S.photos, e.leadId, S.off, d) : [], sg = e && v ? L.signing(deal(e.id), L.prices(e, d), Date.now()) : null;
    var url = e && e.leadId ? K.customerUrl(e.leadId) : '';
    return '<div class="pz-rep">' + bar('<button type="button" class="pz-btn" data-pz="find">Back</button>') +
      '<h1 class="pz-who">' + esc((v && v.who) || (l && K.leadName(l)) || 'This estimate') + '</h1><p class="pz-place">' + esc(v ? v.place : '') + '</p>' + (S.saw ? '<p class="pz-saw" role="status">Last picked on screen: <b>' + esc(S.saw) + '</b>. Nothing was changed on the estimate.</p>' : '') +
      (S.bad ? K.failNote(S.bad, 'data-pz="again"') : '') +
      (v ? '<div class="pz-sec"><h2 class="pz-h">They’ll see</h2><ul class="pz-adds">' + v.cards.map(function (c) { return '<li><span>' + esc(c.label) + '</span><b>' + L.money(c.cents) + '</b></li>'; }).join('') + '</ul><p class="pz-fine">Your costs, margins and notes are not on it, and neither is any other customer.</p></div>' +
        '<div class="pz-sec"><h2 class="pz-h">Photos</h2>' + (ph.length ? '<p class="pz-fine">Tap one to leave it out.</p><div class="pz-strip">' + ph.map(function (p, i) { return '<button type="button" class="pz-photo' + (p.on ? '' : ' is-off') + '" data-pz="photo" data-id="' + esc(p.id) + '" aria-pressed="' + p.on + '" aria-label="Photo ' + (i + 1) + (p.on ? ', shown' : ', left out') + '"><img src="' + esc(p.src) + '" alt=""><span>' + (p.on ? 'Shown' : 'Left out') + '</span></button>'; }).join('') + '</div>' : '<p class="pz-fine">No photos on this customer yet. The photo row won’t show.</p>') + '</div>' +
        '<div class="pz-sec"><h2 class="pz-h">Signing</h2><p class="pz-fine">' + (sg && sg.state === 'ready' ? 'The signing page is ready. They can open it with Review and sign.' : (sg && sg.state === 'old' ? 'The signing page is out of date, so Review and sign won’t show.' : 'There is no signing page yet, so Review and sign won’t show.') + ' To make one, open the estimate and press Send to homeowner or Sign on this phone.') + '</p>' + (url && !(sg && sg.state === 'ready') ? '<a class="pz-btn" href="' + esc(url) + '">Open the customer</a>' : '') + '</div>'
        : S.bad ? '' : '<p class="pz-fine" role="status">Getting it ready…</p>') +
      '<div class="pz-bar"><p class="pz-fine">Turn on Do Not Disturb first. Your phone’s own notifications can still show over this screen.</p><div class="pz-acts"><button type="button" class="pz-btn pz-go" data-pz="start"' + (v ? '' : ' disabled') + '>Start presenting</button></div></div></div>';
  }
  function show() {
    // Whatever goes wrong here, the homeowner sees a calm page and nobody's name.
    try { if (S.view) return L.showHtml(S.view, { pick: S.pick, ask: S.ask, big: S.big }); } catch (e) { /* the waiting page */ }
    var co = null; try { co = L.company(brand()); } catch (e) { /* no name then */ }
    return L.waitHtml(co, Date.now() - S.since > STUCK_MS);
  }

  // ── paint ────────────────────────────────────────────────────────────
  function homeActive() { var v = doc.querySelector('.view.active'); return !v || !v.id || v.id === 'view-home'; }
  function place() { if (S.step === 'show') { rootEl.hidden = false; html.classList.add('lk-overlay-on'); } else K.setOverlay(rootEl, homeActive()); }
  function render() {
    if (!rootEl) return;
    var h = S.step === 'show' ? show() : S.step === 'find' ? find() : S.step === 'setup' ? setup() : cover();
    var had = true;
    if (h !== painted) {
      var a = doc.activeElement, on = a && rootEl.contains(a) ? a : null, was = on && on.getAttribute('data-pz'), id = on && on.getAttribute('data-id'), typing = on && on.id === 'pzFind', strip = rootEl.querySelector('.pz-deck'), x = strip ? strip.scrollLeft : 0;
      painted = h;
      rootEl.innerHTML = h;
      var co = L.company(brand());
      rootEl.style.setProperty('--pz-accent', co.accent); rootEl.style.setProperty('--pz-ink', co.ink);
      had = !!strip; strip = rootEl.querySelector('.pz-deck'); if (strip && x) strip.scrollLeft = x;
      var back = typing ? rootEl.querySelector('#pzFind') : was ? rootEl.querySelector('[data-pz="' + was + '"]' + (id ? '[data-id="' + id + '"]' : '')) : null;
      if (back) { back.focus({ preventScroll: true }); if (typing) back.setSelectionRange(S.q.length, S.q.length); }
    }
    rootEl.setAttribute('data-step', S.step);
    place();
    // a phone shows one package at a time: open on the one the total is for
    var deck = !had && rootEl.querySelector('.pz-deck'), sel = deck && deck.querySelector('.is-on');
    if (sel && deck.scrollWidth > deck.clientWidth) { var d = deck.getBoundingClientRect(), c = sel.getBoundingClientRect(); deck.scrollLeft += c.left + c.width / 2 - d.left - d.width / 2; }
  }

  // ── actions ──────────────────────────────────────────────────────────
  function onClick(ev) {
    var t = ev.target && ev.target.closest ? ev.target.closest('[data-pz]') : null;
    if (!t) return;
    ev.preventDefault();
    var a = t.getAttribute('data-pz'), id = t.getAttribute('data-id') || '';
    if (S.step === 'show') {
      if (a === 'pick') { S.pick = id; keep(); render(); }
      else if (a === 'ask') { S.ask = !S.ask; render(); }
      else if (a === 'big') { S.big = id; render(); var b = rootEl.querySelector('[data-pz="small"]'); if (b) b.focus(); }
      else if (a === 'small') { S.big = ''; render(); }
      // a screen reader's press has no hold: its second press leaves
      else if (a === 'exit' && ev.detail === 0 && !pressed) { if (t.classList.contains('is-sure')) leave(); else t.classList.add('is-sure'); }
      pressed = false;
      return;
    }
    if (a === 'menu') { S.menu = !S.menu; render(); }
    else if (a === 'goto') { S.menu = false; if (typeof W.goTo === 'function') W.goTo(t.getAttribute('data-to')); setTimeout(render, 80); }
    else if (a === 'cover') { S.step = 'cover'; S.q = ''; S.saw = ''; render(); }
    else if (a === 'find') { S.step = 'find'; S.menu = false; S.saw = ''; render(); var f = rootEl.querySelector('#pzFind'); if (f) f.focus(); }
    else if (a === 'choose') { S.saw = ''; choose(id); }
    else if (a === 'photo') { S.off[id] = !S.off[id]; render(); }
    else if (a === 'again') { load(); }
    else if (a === 'start') { start(); }
  }
  function onInput(ev) { if (ev.target.id !== 'pzFind') return; S.q = ev.target.value; painted = ''; var h = rootEl.querySelector('#pzHits'); if (h) h.innerHTML = results(); }
  function holdOn(ev) {
    var t = ev.target && ev.target.closest ? ev.target.closest('[data-pz="exit"]') : null;
    if (!t || S.step !== 'show' || holdT) return;
    pressed = true;
    t.classList.add('is-held');
    holdT = setTimeout(function () { holdT = null; leave(); }, HOLD_MS);
  }
  function holdOff() { if (holdT) clearTimeout(holdT); holdT = null; var t = rootEl && rootEl.querySelector('.pz-exit'); if (t) t.classList.remove('is-held'); }
  // While a homeowner has the screen no key reaches the CRM behind it.
  function onKey(ev) {
    if (!rootEl) return;
    if (S.step !== 'show') { if (ev.type === 'keydown' && ev.key === 'Escape' && S.menu && !rootEl.hidden) { S.menu = false; render(); } return; }
    ev.stopImmediatePropagation();
    if (ev.type === 'keyup') { holdOff(); return; }
    var on = doc.activeElement, exit = on && on.getAttribute && on.getAttribute('data-pz') === 'exit';
    if (exit && (ev.key === ' ' || ev.key === 'Enter')) { ev.preventDefault(); holdOn({ target: on }); return; }
    if (ev.key === 'Escape') { ev.preventDefault(); if (S.big || S.ask) { S.big = ''; S.ask = false; render(); } return; }
    if (/^Arrow/.test(ev.key) && on && on.getAttribute && on.getAttribute('role') === 'radio' && S.view) {
      ev.preventDefault();
      var ids = S.view.cards.map(function (c) { return c.id; }), i = ids.indexOf(on.getAttribute('data-id')) + (/Right|Down/.test(ev.key) ? 1 : -1);
      S.pick = ids[(i + ids.length) % ids.length]; keep(); render();
      var n = rootEl.querySelector('[data-pz="pick"][data-id="' + S.pick + '"]'); if (n) n.focus();
      return;
    }
    if ((ev.ctrlKey || ev.metaKey) && !/^[cr+=\-0]$/i.test(ev.key)) ev.preventDefault();   // the CRM's search, the browser's save and print
    if (ev.key === 'Tab' && !rootEl.contains(on)) { ev.preventDefault(); rootEl.focus(); }
  }

  function tick() {
    if (!rootEl) return;
    if (S.step === 'show') {
      place();
      if (S.view) {
        // the signing page can be read a moment after the rest
        if (!S.view.sign && (S.looks = (S.looks || 0) + 1) < 20) { var v = build(); if (v && v.sign && JSON.stringify(v.cards) === JSON.stringify(S.view.cards)) { S.view = v; render(); } }
        return;
      }
      if (uid() && S.saver && S.saver !== uid()) { unlock(); reset(); render(); return; }   // somebody else signed in: nothing of the last account
      if (!S.asked && estimate(S.estId)) { S.asked = true; load(); }
      else if (S.asked && S.bad && Date.now() - S.tried > 8000) { S.tried = Date.now(); load(); }
      render();
    } else if (!doc.hidden && !rootEl.hidden) {
      if (S.step === 'find') { var h = rootEl.querySelector('#pzHits'), r = results(); if (h && h.innerHTML !== r && S.saw2 !== r) { S.saw2 = r; h.innerHTML = r; } }
      else render();
    }
  }

  function mount() {
    left = false;
    if (rootEl) return;                        // still in the homeowner's hands
    reset();
    var k = html.classList.contains('pz-lock') ? kept() : null;
    if (k) { S.step = 'show'; S.estId = String(k.id); S.saver = k.uid; S.pick = String(k.pick || ''); (k.off || []).forEach(function (i) { S.off[i] = true; }); S.tried = Date.now(); if (!title) title = 'NBD Pro'; }
    else if (html.classList.contains('pz-lock')) { unlock(); setTimeout(E.refresh, 0); }   // too old, or not readable: the rep's own layout
    rootEl = doc.createElement('div');
    rootEl.id = 'nbdPresentRoot';
    rootEl.className = 'pz-root';
    rootEl.tabIndex = -1;
    doc.body.appendChild(rootEl);
    html.classList.add('pz-up');
    rootEl.addEventListener('click', onClick);
    rootEl.addEventListener('input', onInput);
    rootEl.addEventListener('pointerdown', holdOn);
    rootEl.addEventListener('contextmenu', function (ev) { if (S.step === 'show') ev.preventDefault(); });
    ['pointerup', 'pointercancel', 'blur'].forEach(function (n) { W.addEventListener(n, holdOff); });
    W.addEventListener('keydown', onKey, true);
    W.addEventListener('keyup', onKey, true);
    try {
      var wait = null;
      mo = new MutationObserver(function () { if (wait) return; wait = setTimeout(function () { wait = null; if (rootEl) place(); }, 60); });
      mo.observe(doc.body, { attributes: true, subtree: true, attributeFilter: ['class'] });
    } catch (e) { /* the next tick does it */ }
    render();
    timer = setInterval(tick, 1000);
    tick();
  }
  function teardown() {
    if (timer) clearInterval(timer);
    timer = null; holdOff();
    ['pointerup', 'pointercancel', 'blur'].forEach(function (n) { W.removeEventListener(n, holdOff); });
    W.removeEventListener('keydown', onKey, true);
    W.removeEventListener('keyup', onKey, true);
    if (mo) { mo.disconnect(); mo = null; }
    if (rootEl && rootEl.parentNode) rootEl.parentNode.removeChild(rootEl);
    rootEl = null; left = false;
    unlock();
    html.classList.remove('pz-up');
    K.clearOverlay();
    reset();
  }
  // Another layout was asked for while a homeowner has the screen: it waits until the rep leaves.
  function unmount() { if (S.step === 'show') { left = true; return; } teardown(); }

  E.implement('present', {
    mount: mount, unmount: unmount,
    customer: function () { var e = S.step !== 'show' && S.estId ? estimate(S.estId) : null; return e && e.leadId ? e.leadId : null; },
    openCustomer: function (id) {
      if (S.step === 'show') return;
      var e = (W._estimates || []).filter(function (x) { return x && String(x.leadId) === String(id) && !L.blocked(x, deps()); })[0];
      if (e) choose(e.id);
    },
  });
})(typeof window !== 'undefined' ? window : null);

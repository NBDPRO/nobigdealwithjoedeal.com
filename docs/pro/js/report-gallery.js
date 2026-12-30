/**
 * report-gallery.js: the phone page behind a shared photo report link (functions/photo-report-gallery.js, 2026-12-29).
 * Tap a photo to see it large; swipe, the arrows or the keyboard for the next one; Esc, the X or the phone's own back
 * closes it. Without this file every photo is still a plain link to its large copy. No inline script, no cookie,
 * nothing from another site.
 */
(function (root) {
  'use strict';
  var doc = root && root.document;
  if (!doc) return;
  var link = doc.querySelector('meta[name="nbd-report-token"]');
  if (link && root.NBDViewBeacon) root.NBDViewBeacon.page('report', link.getAttribute('content')); // time on screen (J-129)
  var tiles = Array.prototype.slice.call(doc.querySelectorAll('[data-rg]')), at = -1, big = null, opener = null, startX = null, startY = 0;
  if (!tiles.length) return;

  function el(tag, cls, text) { var n = doc.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  // Each photo once, in page order. One that is in a before and after pair and in its section counts as the section's.
  function live() {
    var byNo = {}, order = [];
    tiles.forEach(function (t) {
      var no = t.getAttribute('data-rg');
      if (t.classList.contains('is-gone')) return;
      if (!byNo[no]) order.push(no);
      if (!byNo[no] || !t.querySelector('.rg-stamp')) byNo[no] = t;
    });
    return order.map(function (no) { return byNo[no]; });
  }
  function button(label, text, run) { var b = el('button', '', text); b.type = 'button'; b.setAttribute('aria-label', label); b.addEventListener('click', run); return b; }

  function draw() {
    var all = live(), t = all[at];
    if (!t) { close(); return; }
    big.img.src = t.getAttribute('href');
    big.img.alt = (t.querySelector('img') || {}).alt || '';
    big.count.textContent = t.getAttribute('data-rg-name') + ' (' + (at + 1) + ' of ' + all.length + ')';
    big.words.textContent = '';
    var cap = t.querySelector('.rg-cap');
    if (cap) Array.prototype.forEach.call(cap.children, function (l) { big.words.appendChild(el('span', '', l.textContent)); });
    big.prev.disabled = at === 0;
    big.next.disabled = at === all.length - 1;
  }
  function go(by) {
    var to = at + by;
    if (!big || to < 0 || to >= live().length) return;
    at = to;
    draw();
  }
  function remove() {
    if (!big) return;
    big.box.remove();
    big = null;
    doc.documentElement.style.overflow = '';
    if (opener && opener.focus) opener.focus();
  }
  // The phone's back button closes the photo instead of leaving the report.
  function close() { if (big && root.history && root.history.state && root.history.state.rg) root.history.back(); else remove(); }

  function open(tile) {
    opener = tile;
    at = live().map(function (t) { return t.getAttribute('data-rg'); }).indexOf(tile.getAttribute('data-rg'));
    if (at === -1) return;
    var box = el('div', 'rg-big'), bar = el('div', 'rg-bar'), nav = el('div', 'rg-nav');
    box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-label', 'Photo');
    big = { box: box, img: el('img'), count: el('span'), words: el('div', 'rg-words'), prev: button('Previous photo', '‹', function () { go(-1); }), next: button('Next photo', '›', function () { go(1); }), x: button('Close', '×', close) };
    big.count.setAttribute('aria-live', 'polite');
    bar.appendChild(big.count); bar.appendChild(big.x);
    nav.appendChild(big.prev); nav.appendChild(big.next);
    [bar, big.img, big.words, nav].forEach(function (n) { box.appendChild(n); });
    box.addEventListener('touchstart', function (e) { startX = e.touches.length === 1 ? e.touches[0].clientX : null; startY = e.touches[0].clientY; }, { passive: true });
    box.addEventListener('touchend', function (e) {
      if (startX == null || !e.changedTouches[0]) return;
      var x = e.changedTouches[0].clientX - startX, y = e.changedTouches[0].clientY - startY;
      startX = null;
      // Zoomed in, a drag looks around the photo.
      if (root.visualViewport && root.visualViewport.scale > 1.05) return;
      if (Math.abs(x) > 45 && Math.abs(x) > Math.abs(y) * 1.5) go(x < 0 ? 1 : -1);
    });
    doc.body.appendChild(box);
    doc.documentElement.style.overflow = 'hidden';
    if (root.history && root.history.pushState) root.history.pushState({ rg: 1 }, '');
    draw();
    big.x.focus();
  }

  doc.addEventListener('click', function (e) {
    var t = e.target.closest && e.target.closest('[data-rg]');
    if (!t || e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.preventDefault();
    open(t);
  });
  doc.addEventListener('keydown', function (e) {
    if (!big) return;
    if (e.key === 'Escape') close();
    else if (e.key === 'ArrowLeft') go(-1);
    else if (e.key === 'ArrowRight') go(1);
    else if (e.key === 'Tab') {   // stay on the photo's own buttons
      var f = [big.x, big.prev, big.next].filter(function (b) { return !b.disabled; }), i = f.indexOf(doc.activeElement);
      e.preventDefault();
      f[(i + (e.shiftKey ? f.length - 1 : 1)) % f.length].focus();
    }
  });
  root.addEventListener('popstate', remove);
  // A photo the company has deleted since: its tile goes, not a broken picture.
  tiles.forEach(function (t) { var img = t.querySelector('img'); if (img) img.addEventListener('error', function () { t.classList.add('is-gone'); }); });
})(typeof window !== 'undefined' ? window : null);

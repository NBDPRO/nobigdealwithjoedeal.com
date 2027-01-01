/**
 * doc-scan.js: scan a paper of several pages into one PDF on the customer's documents (ADD-13, 2026-12-29).
 *
 * Client flag `docScanner`, default OFF. customer-signed-doc-upload.js loads this file only when the flag is on; it
 * puts one more button in the Documents tab's upload panel (customer page), and the phone job screen's Documents
 * list gets one more row (dashboard-actions.js). Each photo can be cropped by its four corners (a photo
 * taken at an angle comes out straight) and turned; the pages are saved as ONE PDF through the same upload the panel
 * already uses (handleSignedDocUpload), under a type: insurer scope, signed paper, other paper.
 *
 * - Nothing is read off the paper: no AI, no text recognition.
 * - A picture of a check is refused when "A check" is picked: it carries the account number. Nothing is detected.
 * - Receipts have their own scanner (Expenses); this one is for every other paper.
 */
(function (root) {
  'use strict';

  const MAX_PAGES = 20;
  const WORK_EDGE = 2200;    // a photo is shrunk to this before it is worked on
  const PAGE_EDGE = 1700;    // the long edge of a finished page (about 155 dpi on letter paper)
  const KINDS = [
    ['insurer_scope', 'Insurer scope'],
    ['signed', 'Signed paper'],
    ['other', 'Other paper'],
    ['check', 'A check'],
  ];
  const NO_CHECKS = 'Don\'t save a picture of a check: it shows the bank account number. Type the check\'s number, amount and date instead.';

  // ── The straightening, pure ────────────────────────────────────────────
  /** The four corners go around the page without crossing. */
  function isConvex(q) {
    let sign = 0;
    for (let i = 0; i < 4; i++) {
      const a = q[i], b = q[(i + 1) % 4], c = q[(i + 2) % 4];
      const z = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
      if (Math.abs(z) < 1e-6 || (sign && Math.sign(z) !== sign)) return false;
      sign = Math.sign(z);
    }
    return sign > 0;
  }
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  /** The size a page comes out at: its longer sides, shrunk to PAGE_EDGE, never enlarged. */
  function outSize(q, edge) {
    const w = Math.max(dist(q[0], q[1]), dist(q[3], q[2])), h = Math.max(dist(q[0], q[3]), dist(q[1], q[2]));
    const k = Math.min(1, (edge || PAGE_EDGE) / Math.max(w, h, 1));
    return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
  }
  /** [a..h]: maps a point (0..1, 0..1) of the finished page to the photo. Corners: top left, top right, bottom right, bottom left. */
  function mapping(q) {
    const [p0, p1, p2, p3] = q;
    const sx = p0.x - p1.x + p2.x - p3.x, sy = p0.y - p1.y + p2.y - p3.y;
    const dx1 = p1.x - p2.x, dx2 = p3.x - p2.x, dy1 = p1.y - p2.y, dy2 = p3.y - p2.y;
    const den = dx1 * dy2 - dx2 * dy1;
    const g = (sx * dy2 - dx2 * sy) / den, h = (dx1 * sy - sx * dy1) / den;
    return [p1.x - p0.x + g * p1.x, p3.x - p0.x + h * p3.x, p0.x, p1.y - p0.y + g * p1.y, p3.y - p0.y + h * p3.y, p0.y, g, h];
  }
  /** Photo pixels (RGBA) → the page inside the four corners, straight. */
  function straighten(src, sw, sh, q, w, h) {
    const m = mapping(q), out = new Uint8ClampedArray(w * h * 4);
    let o = 0;
    for (let y = 0; y < h; y++) {
      const v = (y + 0.5) / h;
      for (let x = 0; x < w; x++, o += 4) {
        const u = (x + 0.5) / w, d = m[6] * u + m[7] * v + 1;
        const fx = Math.min(sw - 1, Math.max(0, (m[0] * u + m[1] * v + m[2]) / d - 0.5));
        const fy = Math.min(sh - 1, Math.max(0, (m[3] * u + m[4] * v + m[5]) / d - 0.5));
        const x0 = fx | 0, y0 = fy | 0, x1 = x0 + 1 < sw ? x0 + 1 : x0, y1 = y0 + 1 < sh ? y0 + 1 : y0, ax = fx - x0, ay = fy - y0;
        const a = (y0 * sw + x0) * 4, b = (y0 * sw + x1) * 4, c = (y1 * sw + x0) * 4, e = (y1 * sw + x1) * 4;
        for (let k = 0; k < 3; k++) out[o + k] = (src[a + k] * (1 - ax) + src[b + k] * ax) * (1 - ay) + (src[c + k] * (1 - ax) + src[e + k] * ax) * ay;
        out[o + 3] = 255;
      }
    }
    return out;
  }
  const corners = (w, h) => [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }];
  const untouched = (q, w, h) => corners(w, h).every((c, i) => c.x === q[i].x && c.y === q[i].y);
  /** Where a picture sits on a letter page (inches), whole, centered. */
  function placeOnPage(w, h) {
    const wide = w > h, pw = wide ? 11 : 8.5, ph = wide ? 8.5 : 11, k = Math.min(pw / w, ph / h);
    return { orientation: wide ? 'landscape' : 'portrait', x: (pw - w * k) / 2, y: (ph - h * k) / 2, w: w * k, h: h * k };
  }
  /** Why these pages can't be saved, or ''. */
  function refusal(kind, count) {
    if (kind === 'check') return NO_CHECKS;
    if (!KINDS.some((k) => k[0] === kind)) return 'Pick what this paper is.';
    if (!(count > 0)) return 'Add at least one page.';
    return count > MAX_PAGES ? 'Up to ' + MAX_PAGES + ' pages in one scan.' : '';
  }
  const fileName = (kind, d) => KINDS.find((k) => k[0] === kind)[1].replace(/\s+/g, '-') + '-' + d.getFullYear() + '-'
    + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') + '.pdf';

  const pure = { MAX_PAGES, KINDS, NO_CHECKS, isConvex, outSize, mapping, straighten, corners, placeOnPage, refusal, fileName };
  if (typeof module === 'object' && module.exports) module.exports = pure;
  const doc = root && root.document;
  if (!doc || root.NBDDocScan) return;

  // ── The screen ─────────────────────────────────────────────────────────
  function el(tag, cls, text, attrs) {
    const n = doc.createElement(tag);
    if (cls) n.className = cls;
    if (text) n.textContent = text;
    Object.keys(attrs || {}).forEach((k) => n.setAttribute(k, attrs[k]));
    return n;
  }
  function button(text, cls, run) {
    const b = el('button', 'btn ' + (cls || ''), text, { type: 'button' });
    b.addEventListener('click', run);
    return b;
  }

  /** A photo file → a canvas no larger than WORK_EDGE, the right way up. */
  async function readPhoto(file) {
    let pic = null;
    if (typeof root.createImageBitmap === 'function') {
      try { pic = await root.createImageBitmap(file, { imageOrientation: 'from-image' }); } catch (e) { pic = null; }
    }
    if (!pic) {
      const url = URL.createObjectURL(file);
      try {
        pic = await new Promise((yes, no) => { const i = new Image(); i.onload = () => yes(i); i.onerror = () => no(new Error('That picture could not be opened.')); i.src = url; });
      } finally { URL.revokeObjectURL(url); }
    }
    const w = pic.naturalWidth || pic.width, h = pic.naturalHeight || pic.height, k = Math.min(1, WORK_EDGE / Math.max(w, h));
    const c = el('canvas');
    c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
    c.getContext('2d').drawImage(pic, 0, 0, c.width, c.height);
    if (pic.close) pic.close();
    return c;
  }
  function turned(c) {
    const t = el('canvas');
    t.width = c.height; t.height = c.width;
    const g = t.getContext('2d');
    g.translate(t.width, 0); g.rotate(Math.PI / 2); g.drawImage(c, 0, 0);
    return t;
  }
  /** The photo and its corners → one finished page. */
  function finish(photo, q) {
    const s = outSize(q), c = el('canvas');
    c.width = s.w; c.height = s.h;
    const g = c.getContext('2d');
    if (untouched(q, photo.width, photo.height)) g.drawImage(photo, 0, 0, s.w, s.h);
    else {
      const px = photo.getContext('2d').getImageData(0, 0, photo.width, photo.height).data;
      const out = g.createImageData(s.w, s.h);
      out.data.set(straighten(px, photo.width, photo.height, q, s.w, s.h));
      g.putImageData(out, 0, 0);
    }
    return { w: s.w, h: s.h, jpeg: c.toDataURL('image/jpeg', 0.78) };
  }

  async function makePdf(pages, kind) {
    if (!root.jspdf && root.ScriptLoader) await root.ScriptLoader.load('/assets/vendor/jspdf/4.2.1/jspdf.umd.min.js');
    if (!root.jspdf) throw new Error('The PDF maker did not load. Check your connection and try again.');
    let pdf = null;
    pages.forEach((p) => {
      const at = placeOnPage(p.w, p.h);
      if (!pdf) pdf = new root.jspdf.jsPDF({ unit: 'in', format: 'letter', orientation: at.orientation });
      else pdf.addPage('letter', at.orientation);
      pdf.addImage(p.jpeg, 'JPEG', at.x, at.y, at.w, at.h);
    });
    return new File([pdf.output('blob')], fileName(kind, new Date()), { type: 'application/pdf' });
  }

  function open() {
    if (root.NBDRole && !root.NBDRole.guard()) return;
    if (doc.querySelector('.dsc-wrap')) return;
    const forLead = root._customerId, back = doc.activeElement;
    const pages = [], waiting = [];
    let photo = null, q = null, busy = false;

    const wrap = el('div', 'dsc-wrap'), box = el('div', 'dsc-box', '', { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Scan a paper' });
    const close = () => { doc.removeEventListener('keydown', onKey); wrap.remove(); if (back && back.focus) back.focus(); };
    const ask = async () => {
      if (busy) return;
      if (pages.length || photo) {
        const confirmIt = root.nbdConfirm || ((m) => Promise.resolve(root.confirm(m)));
        if (!(await confirmIt('Close without saving these pages?'))) return;
      }
      close();
    };
    const onKey = (e) => { if (e.key === 'Escape') ask(); };

    const head = el('div', 'dsc-head');
    head.append(el('div', 'panel-title', 'Scan a paper'), button('Close', 'btn-ghost', ask));
    const label = el('label', 'dsc-label', 'What is this paper?', { for: 'dscKind' });
    const kind = el('select', 'dsc-select', '', { id: 'dscKind' });
    kind.append(el('option', '', 'Pick one', { value: '' }));
    KINDS.forEach((k) => kind.append(el('option', '', k[1], { value: k[0] })));
    const note = el('div', 'dsc-note', '', { role: 'status', 'aria-live': 'polite' });

    const take = el('input', 'dsc-file', '', { type: 'file', accept: 'image/*', capture: 'environment', 'aria-label': 'Take a photo of a page' });
    const pick = el('input', 'dsc-file', '', { type: 'file', accept: 'image/*', multiple: '', 'aria-label': 'Pick photos of the pages' });
    const add = el('div', 'dsc-row');
    add.append(button('Photograph a page', 'btn-orange', () => take.click()), button('Pick from photos', '', () => pick.click()));

    const editor = el('div', 'dsc-editor');
    const stage = el('div', 'dsc-stage'), view = el('canvas', 'dsc-view', '', { 'aria-hidden': 'true' });
    const NAMES = ['Top left corner', 'Top right corner', 'Bottom right corner', 'Bottom left corner'];
    const dots = NAMES.map((n, i) => {
      const d = el('button', 'dsc-dot', '', { type: 'button', 'aria-label': n + '. Drag it, or use the arrow keys.' });
      const move = (x, y) => { q[i] = { x: Math.min(photo.width, Math.max(0, x)), y: Math.min(photo.height, Math.max(0, y)) }; paint(); };
      d.addEventListener('pointerdown', (e) => { e.preventDefault(); d.setPointerCapture(e.pointerId); d.focus(); });
      d.addEventListener('pointermove', (e) => {
        if (!photo || !d.hasPointerCapture(e.pointerId)) return;
        const r = view.getBoundingClientRect();
        move((e.clientX - r.left) * photo.width / r.width, (e.clientY - r.top) * photo.height / r.height);
      });
      d.addEventListener('keydown', (e) => {
        const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
        if (!step || !photo) return;
        e.preventDefault();
        const k = photo.width / 100;
        move(q[i].x + step[0] * k, q[i].y + step[1] * k);
      });
      return d;
    });
    stage.append(view, ...dots);
    const tools = el('div', 'dsc-row');
    tools.append(
      button('Turn', '', () => { photo = turned(photo); q = corners(photo.width, photo.height); paint(); }),
      button('Throw away', '', () => next(true)),
      button('Keep this page', 'btn-orange', () => {
        if (!isConvex(q)) { say('The corners are crossed. Drag them back around the page.', true); return; }
        pages.push(finish(photo, q));
        next(true);
      }));
    editor.append(el('div', 'dsc-hint', 'Drag the four corners onto the corners of the paper. Leave them to keep the whole photo.'), stage, tools);

    const list = el('div', 'dsc-pages');
    const save = button('Save as one PDF', 'btn-orange', onSave);

    function say(m, bad) { note.textContent = m || ''; note.classList.toggle('dsc-bad', !!bad); }
    function paint() {
      view.width = photo.width; view.height = photo.height;
      const g = view.getContext('2d');
      g.drawImage(photo, 0, 0);
      g.beginPath();
      g.rect(0, 0, view.width, view.height);
      q.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)));
      g.closePath();
      g.fillStyle = 'rgba(18,34,61,.55)';
      g.fill('evenodd');
      dots.forEach((d, i) => { d.style.left = (100 * q[i].x / photo.width) + '%'; d.style.top = (100 * q[i].y / photo.height) + '%'; });
    }
    function draw() {
      const check = kind.value === 'check';
      add.hidden = check || !kind.value || !!photo || busy;
      editor.hidden = check || !photo;
      save.hidden = check || !!photo || !pages.length;
      save.disabled = busy;
      kind.disabled = busy;
      list.replaceChildren(...pages.map((p, i) => {
        const n = i + 1, card = el('figure', 'dsc-page');
        card.append(el('img', '', '', { src: p.jpeg, alt: 'Page ' + n }), el('figcaption', '', 'Page ' + n));
        const row = el('div', 'dsc-row');
        const earlier = button('Move up', 'btn-ghost', () => { pages.splice(i - 1, 0, pages.splice(i, 1)[0]); draw(); });
        earlier.disabled = !i || busy;
        const drop = button('Remove', 'btn-ghost', () => { pages.splice(i, 1); draw(); });
        drop.disabled = busy;
        row.append(earlier, drop);
        card.append(row);
        return card;
      }));
      if (check) say(NO_CHECKS, true);
    }
    /** The next photo that is waiting, if any. */
    async function next(done) {
      if (done) { photo = null; q = null; }
      if (!photo && waiting.length) {
        if (pages.length >= MAX_PAGES) { waiting.length = 0; say('Up to ' + MAX_PAGES + ' pages in one scan.', true); } else {
          try { photo = await readPhoto(waiting.shift()); q = corners(photo.width, photo.height); say(''); } catch (e) { say((e && e.message) || 'That picture could not be opened.', true); draw(); return next(false); }
        }
      }
      draw();
      if (photo) paint();
      return undefined;
    }
    [take, pick].forEach((input) => input.addEventListener('change', () => {
      waiting.push(...Array.from(input.files || []));
      input.value = '';
      next(false);
    }));
    kind.addEventListener('change', () => { say(''); draw(); });

    async function onSave() {
      const no = refusal(kind.value, pages.length);
      if (no) { say(no, true); return; }
      if (busy) return;
      // The upload files onto the customer that is open now: never another one's pages.
      if (!forLead || root._customerId !== forLead) { say('A different customer is open now. Close this and scan again from the right customer.', true); return; }
      busy = true; draw(); say('Making the PDF…');
      let filed = false;
      try {
        const file = await makePdf(pages, kind.value);
        // A signed paper goes in exactly as an uploaded signed paper does today.
        filed = await root.handleSignedDocUpload({ files: [file], value: '' }, kind.value === 'signed' ? undefined : { kind: kind.value });
      } catch (e) { say((e && e.message) || 'That did not save. Try again.', true); }
      busy = false;
      if (filed === true) {
        close();
        // The phone job screen's document list repaints on this (dashboard-actions.js).
        root.dispatchEvent(new CustomEvent('nbd:doc-share'));
        return;
      }
      if (note.textContent === 'Making the PDF…') say('Not saved. Your pages are still here.', true);
      draw();
    }

    box.append(head, label, kind, note, add, take, pick, editor, list, save);
    wrap.append(box);
    doc.body.appendChild(wrap);
    doc.addEventListener('keydown', onKey);
    draw();
    kind.focus();
  }

  /** The button in the Documents tab's upload panel. */
  function mount() {
    const beside = doc.querySelector('#signedDocsFold [data-action="uploadSignedDoc"][data-arg="file"]');
    if (!beside || doc.getElementById('docScanBtn')) return;
    const b = button('Scan pages into one PDF', 'dsc-open', () => { open(); });
    b.id = 'docScanBtn';
    beside.insertAdjacentElement('afterend', b);
  }

  root.NBDDocScan = Object.assign({ open, mount }, pure);
  if (root.ScriptLoader) root.ScriptLoader.load('css/doc-scan.css?v=1');
  mount();
})(typeof window !== 'undefined' ? window : null);

/**
 * file-handoff.js — the one place that hands a finished file to the person.
 *
 * WHY. An iPhone / iPad Home Screen app has one window and no browser bar. A
 * file download, or a blob: / data: page opened "in a new tab", replaces that
 * window with the file and leaves no way back: the owner had to force close
 * the app after tapping "Download PDF" (2026-12). So on that platform a file
 * is never downloaded and never opened in a window. It goes to the phone's
 * share sheet (Save to Files, Print, Messages, Mail, AirDrop). Every other
 * platform keeps the plain download it has today.
 *
 * window.NBDFileHandoff
 *   trapped()                      true only in an iPhone / iPad Home Screen app
 *   toFile(data, name, type?)      Blob | ArrayBuffer | string -> File; name, type and bytes kept as given
 *   fetchFile(url, name?, type?)   Promise<File | null>; null when the request is refused, never rejects
 *   hand(what, opts?)              Promise<{ how }>; never rejects
 *       what   a File, or an address (string)
 *       opts   { title, openUrl, preview }
 *       how    'downloaded' | 'opened' | 'shared' | 'cancelled' | 'unavailable' | 'failed'
 *
 * hand(), by platform
 *   Not trapped, File       one attached download link is clicked; its address is released 60 s later -> 'downloaded'
 *   Not trapped, address    window.open(address, '_blank', 'noopener') -> 'opened'
 *   Trapped, File           navigator.share({ files: [file] }) is called before hand() returns, while the tap that
 *                           led here still counts. Shared -> 'shared'. Share sheet dismissed -> 'cancelled', and
 *                           nothing is shown. Refused for any other reason (usually the file took longer to build
 *                           than a tap lasts) -> the small "Your PDF is ready" card, whose button shares from its
 *                           own tap; "Not now" or Escape -> 'cancelled'.
 *   Trapped, cannot share   a plain message and nothing else: no download, no window, no navigation -> 'unavailable'.
 *                           With opts.openUrl the message offers to share that link instead.
 *   Trapped, address        navigator.share({ url, title }), with the same card when refused
 *
 * SEAM — "Preview PDF" (the page view is built in nbd-doc-viewer-export.js; this is the agreed contract)
 *   Option            preview: true
 *   The viewer passes hand(file, { preview: true, title }) from the Preview PDF button, where file is a File of
 *                     type application/pdf (the server copy from fetchFile(), or the phone-built one).
 *   What happens      hand() does NOT open the share sheet. It opens one full-screen sheet (role=dialog) owned by
 *                     this file: a Back button, the title, a Share PDF button, and an empty scrolling area.
 *                     Drawing the pages is the caller's part: when NBDFileHandoff.drawPreview is a function it is
 *                     called once as drawPreview(file, areaElement, onClose). It may return a promise, and
 *                     onClose(fn) registers a clean-up that runs when the sheet closes. If it is missing, throws
 *                     or rejects, the area shows one plain line and Back / Share PDF keep working.
 *                     (pdf.js is vendored at /assets/vendor/pdfjs/; esign-sign.js shows how it is imported.)
 *   What comes back   the usual promise, resolved when the sheet closes (Back or Escape): { how: 'shared' } if the
 *                     file was shared from the sheet, otherwise { how: 'cancelled' }.
 *
 * THE NET (installed only when trapped() is true as this file loads; standalone-compat.js loads it at start-up
 * on that platform). About 25 other buttons still build a Blob and click a hidden download link. Their files are
 * not edited: a programmatic click on a download, blob: or data: link is rerouted to hand() here, and
 * standalone-compat.js sends blob: / data: windows and tapped download links to the two hooks below.
 * fetch() of a blob: or data: address is blocked by the CRM's security policy, so the net keeps each Blob given
 * to URL.createObjectURL while its address is live and for about 10 s after it is revoked (many callers revoke
 * in the same tick; an address that is never revoked costs nothing extra, the browser holds that Blob anyway).
 *   window._nbdHandOffAnchor(a)    a download / blob: / data: link -> hand()
 *   window._nbdOpenBlob(address)   a blob: / data: / same-site file "window": HTML -> the in-app document
 *                                  viewer, any other file -> hand()
 * Everywhere else no prototype and no URL function is touched.
 *
 * LOADING. Not a start-up file on any other platform. standalone-compat.js adds it as a script tag
 * (/pro/js/file-handoff.js?v=N) when window._iosApp is true, and nbd-doc-viewer-export.js asks for it again by the
 * same address when that tag failed; keep the two ?v= the same. A second load is harmless (the guard on the first
 * line below).
 */
(function () {
  'use strict';

  if (window.NBDFileHandoff) return;

  const doc = document;
  const KEEP_AFTER_REVOKE_MS = 10000;
  const KEEP_MAX = 300;
  const kept = new Map();   // blob: address -> Blob (filled by the net only)

  function trapped() {
    const n = window.navigator;
    return !!n && n.standalone === true && n.maxTouchPoints > 0;
  }

  // ── files ────────────────────────────────────────────────────────────────
  const EXT = {
    'application/pdf': 'pdf', 'text/csv': 'csv', 'application/json': 'json', 'application/zip': 'zip',
    'image/png': 'png', 'image/jpeg': 'jpg', 'video/mp4': 'mp4', 'text/html': 'html', 'text/plain': 'txt',
  };
  const BARE_NAME = { pdf: 'Document', csv: 'export', json: 'data', zip: 'files', png: 'image', jpg: 'photo', mp4: 'video', html: 'document', txt: 'file' };
  const bare = (type) => String(type || '').split(';')[0].trim().toLowerCase();
  function typeOfName(name) {
    const m = /\.([a-z0-9]+)$/i.exec(name || '');
    const ext = m ? m[1].toLowerCase().replace(/^jpeg$/, 'jpg') : '';
    return Object.keys(EXT).filter((t) => EXT[t] === ext)[0] || '';
  }
  function nameOfType(type) {
    const ext = EXT[bare(type)];
    return ext ? BARE_NAME[ext] + '.' + ext : 'file';
  }
  function nameOfUrl(url) {
    try {
      const last = new URL(url, window.location.href).pathname.split('/').filter(Boolean).pop();
      return last ? decodeURIComponent(last) : 'file';
    } catch (_) { return 'file'; }
  }
  const isPdf = (file) => bare(file && file.type) === 'application/pdf' || /\.pdf$/i.test((file && file.name) || '');

  function toFile(data, name, type) {
    const n = name || (data && data.name) || 'file';
    const t = type || (data && data.type) || typeOfName(n);
    if (typeof File === 'function' && data instanceof File && data.name === n && data.type === t) return data;
    return new File([data], n, { type: t });
  }

  function fetchFile(url, name, type) {
    let request;
    try { request = window.fetch(url); } catch (_) { return Promise.resolve(null); }
    return Promise.resolve(request)
      .then((res) => (res && res.ok ? res.blob() : null))
      .then((blob) => (blob ? toFile(blob, name || nameOfUrl(url), type || blob.type) : null))
      .catch(() => null);
  }

  /** A data: address as a Blob (it cannot be fetched under the CRM's security policy). */
  function dataBlob(address) {
    if (!/^data:/i.test(address)) return null;
    const comma = address.indexOf(',');
    if (comma < 0) return null;
    const head = address.slice(5, comma);
    const body = address.slice(comma + 1);
    const type = head.split(';')[0] || 'text/plain';
    try {
      if (!/;base64$/i.test(head)) return new Blob([decodeURIComponent(body)], { type: type });
      const bin = atob(body);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return new Blob([bytes], { type: type });
    } catch (_) { return null; }
  }

  // ── the share sheet ──────────────────────────────────────────────────────
  const nav = () => window.navigator || {};
  function canShare(data) {
    const n = nav();
    if (typeof n.share !== 'function') return false;
    if (!data.files) return true;
    try { return typeof n.canShare === 'function' && n.canShare(data) === true; } catch (_) { return false; }
  }
  /** Must run inside a tap: the phone refuses a share that does not follow one. */
  function share(data) {
    try { return Promise.resolve(nav().share(data)); } catch (e) { return Promise.reject(e); }
  }
  // The share sheet was closed, or one is already open (a second tap on a Share button): nothing failed.
  const dismissed = (e) => !!e && (e.name === 'AbortError' || e.name === 'InvalidStateError');
  /** False only when the browser says outright that the tap has gone stale. */
  function tapIsLive() {
    const ua = nav().userActivation;
    return !(ua && ua.isActive === false);
  }

  // ── the card and the preview sheet (DOM builders; classes only) ──────────
  const CSS = [
    // Stacking (2026-12-10): a download tapped inside a CRM overlay must show its card and sheet at once. The CRM's
    // overlays go up to 100001 (canvasser.css; Month Close and the price book are 10050) and its messages to 100000
    // (role-gate), so the sheet is at 200000, a margin of about 100000, and the card, which may open over the sheet's
    // screen and over a message that arrives later, one above it. Under the app's own notices: standalone-compat's
    // .sa-overlay (999999), the confirm dialog (2147483000) and the load-status banner (2147483646).
    '.nbd-fh-back{position:fixed;inset:0;z-index:200001;display:flex;align-items:flex-end;justify-content:center;box-sizing:border-box;background:rgba(0,0,0,.55);padding:max(16px,env(safe-area-inset-top)) max(16px,env(safe-area-inset-right)) max(16px,env(safe-area-inset-bottom)) max(16px,env(safe-area-inset-left))}',
    '.nbd-fh-card{box-sizing:border-box;width:100%;max-width:360px;padding:20px;border-radius:14px;background:var(--s2,#1c1c1e);border:1px solid var(--br,rgba(255,255,255,.1));color:var(--t,#fff);font-family:-apple-system,BlinkMacSystemFont,\'Barlow\',sans-serif;box-shadow:0 12px 40px rgba(0,0,0,.5)}',
    '.nbd-fh-title{margin:0 0 6px;font-size:17px;font-weight:600;line-height:1.3;overflow-wrap:anywhere}',
    '.nbd-fh-text{margin:0 0 4px;font-size:15px;line-height:1.4;overflow-wrap:anywhere}',
    '.nbd-fh-hint,.nbd-fh-note{margin:0 0 4px;font-size:14px;line-height:1.45;color:var(--m,#aaa);overflow-wrap:anywhere}',
    '.nbd-fh-note:empty{display:none}',
    '.nbd-fh-btns{display:flex;flex-wrap:wrap;gap:10px;justify-content:flex-end;margin-top:14px}',
    '.nbd-fh-btn{box-sizing:border-box;min-height:44px;min-width:44px;padding:10px 18px;border:0;border-radius:8px;font-family:inherit;font-size:15px;font-weight:600;cursor:pointer;touch-action:manipulation;-webkit-tap-highlight-color:transparent}',
    '.nbd-fh-go{background:var(--orange,#BD5728);color:#fff}',
    '.nbd-fh-quiet{background:var(--s,#333);color:var(--t,#fff);border:1px solid var(--br,rgba(255,255,255,.15))}',
    '.nbd-fh-btn:focus-visible{outline:2px solid var(--t,#fff);outline-offset:2px}',
    '.nbd-fh-sheet{position:fixed;inset:0;z-index:200000;display:flex;flex-direction:column;box-sizing:border-box;background:var(--s,#111);color:var(--t,#fff);font-family:-apple-system,BlinkMacSystemFont,\'Barlow\',sans-serif;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)}',
    '.nbd-fh-bar{display:flex;align-items:center;gap:8px;padding:8px 12px;border-bottom:1px solid var(--br,rgba(255,255,255,.1))}',
    '.nbd-fh-bar .nbd-fh-title{flex:1;min-width:0;margin:0;font-size:15px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.nbd-fh-sheet .nbd-fh-note{margin:0;padding:8px 12px}',
    '.nbd-fh-pages{flex:1;min-height:0;overflow:auto;-webkit-overflow-scrolling:touch;padding:12px}',
  ].join('\n');

  function el(tag, cls, text) {
    const e = doc.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function button(label, cls) {
    const b = el('button', 'nbd-fh-btn ' + cls, label);
    b.setAttribute('type', 'button');
    return b;
  }
  function asDialog(box, titleEl) {
    titleEl.id = 'nbd-fh-title';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-labelledby', titleEl.id);
  }
  function ensureCss() {
    if (doc.getElementById('nbd-fh-css')) return;
    const s = el('style');
    s.id = 'nbd-fh-css';
    s.textContent = CSS;
    doc.head.appendChild(s);
  }

  let current = null;   // the one card / sheet on screen: { dismiss }

  /**
   * Put a card or sheet on screen: one at a time, focus on `first`, Escape = `dismiss`, Tab kept inside.
   * Returns shut(), which takes it down and puts focus back where it was.
   */
  function show(root, first, dismiss) {
    if (current) current.dismiss();
    ensureCss();
    const before = doc.activeElement;
    const me = { dismiss: dismiss };
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();   // the screen underneath (the document viewer) must not close as well
        dismiss();
      } else if (e.key === 'Tab') {
        const stops = Array.prototype.slice.call(root.querySelectorAll('button'));
        if (!stops.length) return;
        const at = stops.indexOf(doc.activeElement);
        const next = e.shiftKey ? (at <= 0 ? stops.length - 1 : at - 1) : (at < 0 || at === stops.length - 1 ? 0 : at + 1);
        e.preventDefault();
        stops[next].focus();
      }
    };
    doc.addEventListener('keydown', onKey, true);
    doc.body.appendChild(root);
    current = me;
    try { first.focus(); } catch (_) { /* focus is a nicety */ }
    return function shut() {
      doc.removeEventListener('keydown', onKey, true);
      root.remove();
      if (current === me) current = null;
      try { if (before && typeof before.focus === 'function' && doc.contains(before)) before.focus(); } catch (_) { /* same */ }
    };
  }

  /** The small "ready" card. Its Share button calls navigator.share inside its own tap. */
  function readyCard(data, noun, name) {
    return new Promise((resolve) => {
      const root = el('div', 'nbd-fh-back');
      const box = root.appendChild(el('div', 'nbd-fh-card'));
      asDialog(box, box.appendChild(el('h2', 'nbd-fh-title', 'Your ' + noun + ' is ready')));
      if (name) box.appendChild(el('p', 'nbd-fh-text', name));
      box.appendChild(el('p', 'nbd-fh-hint', data.files ? 'Save it to Files, print it or send it.' : 'Send it or copy it.'));
      const note = box.appendChild(el('p', 'nbd-fh-note'));
      note.setAttribute('role', 'status');
      const row = box.appendChild(el('div', 'nbd-fh-btns'));
      const later = row.appendChild(button('Not now', 'nbd-fh-quiet'));
      const go = row.appendChild(button('Share ' + noun, 'nbd-fh-go'));
      let refused = false;
      let busy = false;
      let shut = null;
      const finish = (how) => { shut(); resolve({ how: how }); };
      const giveUp = () => finish(refused ? 'failed' : 'cancelled');
      later.addEventListener('click', giveUp);
      go.addEventListener('click', () => {
        if (busy) return;
        busy = true;
        share(data).then(() => finish('shared'), (e) => {
          busy = false;
          if (dismissed(e)) return;   // share sheet closed: the card stays, the file is still ready
          // The second time it also names the other way to the file (the "cannot share" notice gives the same one).
          note.textContent = 'The share sheet ' + (refused ? 'still ' : '') + 'did not open. Tap Share ' + noun + ' to try again' + (refused ? ', or open the CRM in Safari instead.' : '.');
          refused = true;
        });
      });
      shut = show(root, go, giveUp);
    });
  }

  /** A plain message with OK (and one optional extra button). Resolves as soon as it is on screen. */
  function notice(title, text, extra) {
    const root = el('div', 'nbd-fh-back');
    const box = root.appendChild(el('div', 'nbd-fh-card'));
    asDialog(box, box.appendChild(el('h2', 'nbd-fh-title', title)));
    box.appendChild(el('p', 'nbd-fh-hint', text));
    const row = box.appendChild(el('div', 'nbd-fh-btns'));
    let shut = null;
    const close = () => shut();
    if (extra) {
      const more = row.appendChild(button(extra.label, 'nbd-fh-quiet'));
      more.addEventListener('click', () => { extra.run(); close(); });
    }
    const okBtn = row.appendChild(button('OK', 'nbd-fh-go'));
    okBtn.addEventListener('click', close);
    shut = show(root, okBtn, close);
  }

  function cannotShare(name, o) {
    const link = o && o.openUrl && typeof nav().share === 'function' ? o.openUrl : '';
    notice(
      'This phone can’t share files from the app',
      'Open the CRM in Safari to download ' + (name || 'it') + '.',
      link ? { label: 'Share a link instead', run: () => { share({ url: link }).catch(() => {}); } } : null
    );
    return Promise.resolve({ how: 'unavailable' });
  }

  function gone() {
    notice('That file is no longer ready', 'Go back and tap the button again.');
    return Promise.resolve({ how: 'failed' });
  }

  /** The "Preview PDF" sheet (see SEAM at the top). The caller's drawPreview() fills `pages`. */
  function previewSheet(file, o) {
    return new Promise((resolve) => {
      const noun = isPdf(file) ? 'PDF' : 'file';
      const data = { files: [file] };
      const root = el('div', 'nbd-fh-sheet');
      const bar = root.appendChild(el('div', 'nbd-fh-bar'));
      const back = bar.appendChild(button('Back', 'nbd-fh-quiet'));
      asDialog(root, bar.appendChild(el('h2', 'nbd-fh-title', o.title || file.name || 'Preview')));
      const canGo = trapped() ? canShare(data) : true;
      const go = canGo ? bar.appendChild(button(trapped() ? 'Share ' + noun : 'Download', 'nbd-fh-go')) : null;
      const note = root.appendChild(el('p', 'nbd-fh-note'));
      note.setAttribute('role', 'status');
      const pages = root.appendChild(el('div', 'nbd-fh-pages'));
      const cleanUps = [];
      let shared = false;
      let busy = false;
      let shut = null;
      const close = () => {
        shut();
        cleanUps.forEach((fn) => { try { fn(); } catch (_) { /* the sheet is already gone */ } });
        resolve({ how: shared ? 'shared' : 'cancelled' });
      };
      back.addEventListener('click', close);
      if (!canGo) note.textContent = 'This phone can’t share files from the app. Open the CRM in Safari to download it.';
      if (go) {
        go.addEventListener('click', () => {
          if (!trapped()) { download(file); return; }
          if (busy) return;
          busy = true;
          share(data).then(() => { busy = false; shared = true; note.textContent = ''; }, (e) => {
            busy = false;
            if (!dismissed(e)) note.textContent = 'The share sheet did not open. Tap Share ' + noun + ' to try again.';
          });
        });
      }
      const plain = (line) => { pages.textContent = ''; pages.appendChild(el('p', 'nbd-fh-hint', line)); };
      const cannotDraw = () => plain('The pages can’t be shown here.' + (go ? ' Tap ' + go.textContent + ' to save, print or send the ' + noun + '.' : ''));
      shut = show(root, back, close);
      const draw = api.drawPreview;
      if (typeof draw !== 'function') {
        plain((file.name || 'Your ' + noun) + ' is ready.' + (go ? ' Tap ' + go.textContent + ' to save, print or send it.' : ''));
      } else {
        try { Promise.resolve(draw(file, pages, (fn) => { cleanUps.push(fn); })).catch(cannotDraw); } catch (_) { cannotDraw(); }
      }
    });
  }

  // ── hand() ───────────────────────────────────────────────────────────────
  /** Today's download, for every platform that is not trapped. */
  function download(file) {
    const address = window.URL.createObjectURL(file);
    const a = doc.createElement('a');
    a.href = address;
    a.download = file.name || 'download';
    a.rel = 'noopener';
    a.hidden = true;
    doc.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => { window.URL.revokeObjectURL(address); }, 60000);   // iOS Safari reads the Blob late
    return { how: 'downloaded' };
  }

  function shareOrCard(data, noun, name) {
    if (!tapIsLive()) return readyCard(data, noun, name);
    return share(data).then(() => ({ how: 'shared' }), (e) => (dismissed(e) ? { how: 'cancelled' } : readyCard(data, noun, name)));
  }

  function handAddress(address, o) {
    if (!trapped()) {
      window.open(address, '_blank', 'noopener');
      return Promise.resolve({ how: 'opened' });
    }
    const blob = kept.get(address) || dataBlob(address);
    if (blob) return hand(toFile(blob, nameOfType(blob.type), blob.type), o);
    if (/^(blob|data):/i.test(address)) return gone();
    let url = address;
    try { url = new URL(address, window.location.href).href; } catch (_) { /* share it as given */ }
    const data = { url: url };
    if (o.title) data.title = o.title;
    if (!canShare(data)) {
      notice('This phone can’t share from the app', 'Open the CRM in Safari to get this file.');
      return Promise.resolve({ how: 'unavailable' });
    }
    return shareOrCard(data, 'link', o.title || '');
  }

  function hand(what, opts) {
    const o = opts || {};
    let result;
    try {
      if (typeof what === 'string') result = handAddress(what, o);
      else if (o.preview) result = previewSheet(what, o);
      else if (!trapped()) result = Promise.resolve(download(what));
      else if (!canShare({ files: [what] })) result = cannotShare(what.name, o);
      else result = shareOrCard({ files: [what] }, isPdf(what) ? 'PDF' : 'file', what.name);
    } catch (e) {
      console.warn('[file-handoff] hand() failed:', e);
      return Promise.resolve({ how: 'failed' });
    }
    return result.catch(() => ({ how: 'failed' }));
  }

  // ── the net (installed iPhone / iPad only) ───────────────────────────────
  const isFileLink = (a) => a.hasAttribute('download') || /^(blob|data):/i.test(a.getAttribute('href') || '');

  /** A file address the net caught: a remembered Blob, a data: address, or a file to fetch. */
  function route(address, name, asWindow) {
    const blob = kept.get(address) || dataBlob(address);
    if (blob) {
      if (asWindow && bare(blob.type) === 'text/html' && window.NBDDocViewer && typeof blob.text === 'function') {
        return blob.text().then((html) => {
          // A caller that opens the viewer itself when its window is refused (close-board.js) has done so by
          // now, with the document's own title and file name: leave that one up.
          if (!doc.querySelector('#nbd-doc-viewer-overlay.open')) {
            window.NBDDocViewer.open({ html: html, title: 'Document', filename: 'Document.pdf' });
          }
          return { how: 'opened' };
        }).catch(() => ({ how: 'failed' }));
      }
      return hand(toFile(blob, name || nameOfType(blob.type), blob.type));
    }
    if (/^(blob|data):/i.test(address)) return gone();
    return fetchFile(address, name || nameOfUrl(address)).then((file) => hand(file || address, { title: name }));
  }
  function handOffAnchor(a) {
    let address = '';
    try { address = a.href || a.getAttribute('href') || ''; } catch (_) { /* treated as gone below */ }
    return route(String(address), a.getAttribute('download') || '', false);
  }
  function openBlob(address) {
    return route(String(address || ''), '', true);
  }

  function installNet() {
    const U = window.URL;
    const A = typeof HTMLAnchorElement === 'function' ? HTMLAnchorElement.prototype : null;
    if (!U || !A || typeof U.createObjectURL !== 'function') return;

    const make = U.createObjectURL;
    const revoke = U.revokeObjectURL;
    U.createObjectURL = function (obj) {
      const address = make.apply(U, arguments);
      try {
        if (typeof Blob === 'function' && obj instanceof Blob) {
          kept.set(address, obj);
          if (kept.size > KEEP_MAX) kept.delete(kept.keys().next().value);
        }
      } catch (_) { /* remembering is best-effort */ }
      return address;
    };
    U.revokeObjectURL = function (address) {
      if (kept.has(address)) setTimeout(() => { kept.delete(address); }, KEEP_AFTER_REVOKE_MS);
      return revoke.apply(U, arguments);
    };

    const click = A.click;                  // inherited from HTMLElement
    const dispatch = A.dispatchEvent;       // inherited from EventTarget
    A.click = function () {
      if (isFileLink(this)) { handOffAnchor(this); return undefined; }
      return click.apply(this, arguments);
    };
    A.dispatchEvent = function (ev) {
      if (ev && ev.type === 'click' && !ev.isTrusted && isFileLink(this)) { handOffAnchor(this); return true; }
      return dispatch.apply(this, arguments);
    };

    window._nbdHandOffAnchor = handOffAnchor;
    window._nbdOpenBlob = openBlob;
  }

  const api = { trapped: trapped, toFile: toFile, fetchFile: fetchFile, hand: hand, drawPreview: null };
  window.NBDFileHandoff = api;
  if (trapped()) installNet();
})();

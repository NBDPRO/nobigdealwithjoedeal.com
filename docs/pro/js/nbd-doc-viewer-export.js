/**
 * nbd-doc-viewer-export.js — the document viewer's PDF buttons.
 *
 * ScriptLoader 'docexport' bundle. nbd-doc-viewer.js fetches it ahead of the
 * first tap (a few seconds after start-up, and when a document opens) and
 * keeps a small stub that calls window.NBDDocViewerExport.pdf(env).
 *
 * BY PLATFORM
 *   Everywhere except the installed iPhone / iPad app: "Download PDF", exactly
 *   as it was when this code lived in the viewer. The PDF is built from the
 *   document's HTML (html2pdf) and saved as a download.
 *
 *   Installed iPhone / iPad app (window._iosApp, set by standalone-compat.js).
 *   That app has one window and no browser bar: a download, or a PDF opened
 *   in a new tab, replaces the window and leaves no way back (the owner had to
 *   force close the app, 2026-12). So the PDF is never downloaded and never
 *   opened in a window there. The footer has two buttons instead:
 *     Share PDF     the PDF, as a file, goes to the phone's share sheet
 *                   (Save to Files, Print, Mail, Messages, AirDrop).
 *     Preview PDF   the real pages of that same PDF are drawn inside the app,
 *                   over the viewer, with Back and Share PDF.
 *   Both get the PDF the same way: the server's copy is fetched when the
 *   document has one and nothing is waiting to be signed here; otherwise it is
 *   built on the phone as a file. The file is kept, so a second tap (or Share
 *   after Preview) does not make it again.
 *
 * The share sheet, the "Your PDF is ready" card and the frame of the preview
 * sheet belong to file-handoff.js (window.NBDFileHandoff). This file draws the
 * pages into that sheet with pdf.js, which is fetched only when Preview PDF is
 * tapped (1.7 MB with its worker). If pdf.js cannot load or draw (it needs
 * iOS 17.4 or newer), the sheet says so in one line and Share PDF still works.
 *
 * env, from the viewer:
 *   ctx        the viewer's context for the document that was on screen at the tap ({ html, pdfUrl, title, filename, ... })
 *   now        () => the viewer's context for the document on screen now (null once the viewer is closed)
 *   finalize   () => Promise: asks the signature pad for the signed copy (updates ctx.html). { ok: false, message }
 *              when the pad did not answer in 3 seconds: nothing is made, and the message is shown
 *   flash      (text) => void: the viewer's status pill, which hides itself after 2.5 s
 *   isCurrent  () => boolean: is ctx still the document on screen
 *   preview    truthy for Preview PDF
 *   button     the button that was tapped (focus returns to it after the preview)
 */
(function () {
  'use strict';

  if (window.NBDDocViewerExport) return;

  const PDF_TYPE = 'application/pdf';
  const FETCH_WAIT_MS = 20000;      // the server's copy: then build on the phone instead
  const PREPARE_WAIT_MS = 90000;    // the whole wait: then a plain message, never a status that stays
  const MAX_SHARPNESS = 2;          // device pixels per CSS pixel when drawing a page
  const MAX_PAGE_PX = 1600;         // widest canvas, whatever the screen
  const MAX_SURFACE_PX = 16000000;  // the PDF engine's one drawing surface on an iPhone (see clientPdf)
  const TOO_LONG = {};
  const NO_TOOLS = {};

  let kept = null;      // the last PDF made here: { ctx, html | url, file }; the viewer lets go of it (forget)
  let building = null;  // the html2pdf worker of a build in progress
  let busy = false;     // installed iPhone: one PDF is prepared at a time

  const toast = (msg, kind) => { if (typeof window.showToast === 'function') window.showToast(msg, kind); };

  /** `promise`, or `late` when it has not settled within `ms`. */
  function within(ms, promise, late) {
    let timer;
    const limit = new Promise((resolve) => { timer = setTimeout(() => resolve(late), ms); });
    return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
  }

  // "Page 2 of 4" in the empty 10 mm bottom margin of every page, for a PDF of two pages or more (2026-12-29).
  // pdf: the jsPDF document html2pdf built. Page numbers are never worth losing the PDF over: an error leaves
  // the pages as they are.
  function numberPages(pdf) {
    try {
      const total = pdf.getNumberOfPages();
      if (!(total > 1)) return;
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(8);
      pdf.setTextColor(102, 102, 102);
      for (let n = 1; n <= total; n++) {
        pdf.setPage(n);
        const size = pdf.internal.pageSize;
        pdf.text('Page ' + n + ' of ' + total, size.getWidth() - 10, size.getHeight() - 4.5, { align: 'right' });
      }
    } catch (e) {
      console.warn('[NBDDocViewer] page numbers skipped:', e);
    }
  }

  // ── building the PDF from the document's HTML ────────────────────────────
  // Moved from nbd-doc-viewer.js handlePdf (2026-12-10) with its messages and
  // options unchanged. asFile: return the PDF as a File instead of saving it
  // as a download (the installed iPhone app). Returns undefined after any
  // message it has shown itself.
  async function clientPdf(env, asFile) {
    const flashStatus = env.flash;
    const finalizeSignaturesIfPresent = env.finalize;
    // PR 2b2: html2pdf is lazy (ScriptLoader 'pdfexport' bundle, ~1.1 MB).
    // Load it on the first PDF export, then continue.
    if (typeof window.html2pdf !== 'function') {
      flashStatus('Loading PDF engine…');
      if (window.ScriptLoader && typeof window.ScriptLoader.loadBundle === 'function') {
        await window.ScriptLoader.loadBundle('pdfexport');
      }
      if (typeof window.html2pdf !== 'function') {
        flashStatus('PDF engine unavailable');
        if (typeof window.showToast === 'function') {
          window.showToast('PDF engine failed to load — check your connection and try again.', 'error');
        }
        return;
      }
    }
    // Finalize signatures first so the PDF embeds the signed PNGs.
    // The build reads currentContext.html, which finalize updates.
    const fin = await finalizeSignaturesIfPresent();
    if (fin && fin.ok === false) {
      // `message` is set only by the viewer's 3 second limit on the pad: nothing is made unsigned, and the person
      // is told. Not when that document has left the screen since: no message about it over the next one.
      if (fin.message && !env.isCurrent()) return;
      const missing = (fin.missing || []).join(', ');
      flashStatus(fin.message || 'Sign required: ' + missing);
      if (typeof window.showToast === 'function') {
        window.showToast(fin.message || 'Required signatures missing: ' + missing, 'error');
      }
      return;
    }
    // The viewer was closed, or shows another document, while that waited. In the installed iPhone app nothing
    // is made for a document that is no longer on screen. Everywhere else it is what it was before this code
    // moved: the document on screen NOW is the one that downloads (none: "PDF failed: empty document").
    if (asFile && !env.isCurrent()) return;
    const currentContext = asFile ? env.ctx : env.now();
    flashStatus('Generating PDF...');
    // H-2: no more cross-origin iframe.contentDocument read. Build an
    // off-screen clone from currentContext.html in the parent. Same
    // visual result; no need for allow-same-origin on the iframe.
    const html = currentContext && typeof currentContext.html === 'string'
      ? currentContext.html : '';
    if (!html) {
      flashStatus('PDF failed: empty document');
      return;
    }
    if (asFile && kept && kept.ctx === currentContext && kept.html === html) return kept.file;
    // Parse the full HTML string into a DocumentFragment so we can
    // pull just the <body> content. We DO NOT inject user-generated
    // HTML into the live DOM — html2pdf operates on a detached node.
    const parsed = new DOMParser().parseFromString(html, 'text/html');
    const body = parsed.body;
    if (!body) {
      flashStatus('PDF failed: empty document');
      return;
    }
    // ── Preserve <head> <style> + <link rel="stylesheet"> ──────────
    // html2pdf operates on the body subtree only. Without this, every
    // generator that puts its CSS in <head> renders as an unstyled
    // text dump in Download-PDF (photo-report, contracts, estimates,
    // any future doc). Prepend the head's <style>/<link> nodes inside
    // body so the cloned subtree carries its own styles.
    const headStyleNodes = parsed.head
      ? parsed.head.querySelectorAll('style, link[rel="stylesheet"]')
      : [];
    if (headStyleNodes.length) {
      for (let i = headStyleNodes.length - 1; i >= 0; i--) {
        body.insertBefore(headStyleNodes[i].cloneNode(true), body.firstChild);
      }
    }
    // Defense in depth: strip any <script> / <iframe> / event-handler
    // attrs before handing the tree to html2pdf. parseFromString marks
    // script nodes inert, but html2pdf reparents the tree into the
    // live DOM during rendering — that *could* re-activate them on
    // some engines. This scrub makes that moot.
    body.querySelectorAll('script, iframe, object, embed').forEach(n => n.remove());
    body.querySelectorAll('*').forEach(el => {
      for (const attr of Array.from(el.attributes)) {
        if (/^on/i.test(attr.name)) el.removeAttribute(attr.name);
        if (attr.name.toLowerCase() === 'srcdoc') el.removeAttribute(attr.name);
      }
    });
    const filename = currentContext.filename || 'Document.pdf';
    const opt = {
      margin: [10, 10, 10, 10],
      filename: filename,
      image: { type: 'jpeg', quality: 0.95 },
      html2canvas: { scale: 2, useCORS: true, backgroundColor: '#fff' },
      jsPDF: { unit: 'mm', format: 'letter', orientation: 'portrait' }
    };
    let worker = null;
    try {
      // Clone the body so we don't mutate what the user is viewing.
      // Wait briefly for images to load inside the clone — photo
      // reports have external Firebase Storage URLs that need time.
      // importNode, not cloneNode: a parsed document has no window, so its
      // images never load. Nothing was fetched in the 2 seconds below, and
      // html2pdf placed its page breaks with every photo 0px tall.
      const clone = document.importNode(body, true);
      // Give images 2 seconds to load before generating PDF
      await new Promise(r => setTimeout(r, 2000));
      worker = building = window.html2pdf().set(opt).from(clone);
      if (asFile) {
        // The engine draws the whole document on ONE surface, 2x sharp. iPhones are widely reported to refuse a
        // surface over 16,777,216 pixels (about 6 pages) and hand back a blank one, so a longer document is drawn
        // less sharply, to fit. Not checked on a phone. Download PDF everywhere else is driven as it always was.
        try {
          await worker.toContainer();
          const box = worker.prop.container;
          const fit = Math.sqrt(MAX_SURFACE_PX / (box.offsetWidth * box.offsetHeight));
          if (fit < opt.html2canvas.scale) await worker.set({ html2canvas: Object.assign({}, opt.html2canvas, { scale: fit }) });
        } catch (_) { /* could not be measured: drawn at 2x, as before */ }
        await worker.toPdf();
        numberPages(worker.prop.pdf);
        // outputPdf, never save(): save() clicks a download link.
        const file = new File([await worker.outputPdf('blob')], filename, { type: PDF_TYPE });
        // Not kept for a document that has left the screen: nothing would ever ask for it again.
        if (env.isCurrent()) kept = { ctx: currentContext, html: html, file: file };
        return file;
      }
      await worker.toPdf();        // the drawing; save() then only downloads it
      numberPages(worker.prop.pdf);
      await worker.save();
      flashStatus('✓ PDF downloaded');
      if (typeof window.showToast === 'function') {
        window.showToast('✓ PDF saved to downloads', 'success');
      }
    } catch (e) {
      console.error('[NBDDocViewer] PDF generation failed:', e);
      flashStatus('PDF failed');
      if (typeof window.showToast === 'function') {
        window.showToast('PDF failed: ' + (e.message || 'unknown'), 'error');
      }
    } finally {
      // html2pdf renders inside a see-through cover over the whole page
      // (.html2pdf__overlay) and takes it away only when the render works.
      // After a failed build it stayed, and once the viewer was closed it
      // swallowed every tap on the page underneath. Remove this build's own.
      const cover = worker && worker.prop && worker.prop.overlay;
      if (cover && cover.parentNode) cover.parentNode.removeChild(cover);
      if (building === worker) building = null;
    }
  }

  // ── the installed iPhone / iPad app ──────────────────────────────────────
  const CSS = [
    // The viewer's status pill hides itself 2.5 s after each message; this keeps it up while a PDF is prepared.
    '.nbdv-status.nbdv-hold{display:block}',
    // The viewer puts the pill 70 px up from the bottom of the screen. A phone's footer is taller than that, so
    // a line held there would lie over the buttons: keep it just above the footer instead.
    '.nbdv-body{position:relative}',
    '.nbdv-status{bottom:12px}',
    '.nbdv-pv-count{position:sticky;top:0;z-index:1;box-sizing:border-box;width:max-content;max-width:100%;margin:0 auto 10px;padding:6px 14px;border-radius:999px;background:var(--s2,#1c1c1e);border:1px solid var(--br,rgba(255,255,255,.15));color:var(--t,#fff);font-size:14px;line-height:1.4;text-align:center}',
    '.nbdv-pv-page{box-sizing:border-box;display:grid;place-items:center;width:100%;max-width:900px;margin:0 auto 12px;padding:0;overflow:hidden;border-radius:4px;background:#fff;color:#4c4c4d;font-size:14px;line-height:1.4;text-align:center}',
    '.nbdv-pv-page canvas{display:block;width:100%;height:auto}',
    // Scrolling past the last page must not move the screen underneath: Back returns to it exactly as it was.
    '.nbd-fh-pages{overscroll-behavior:contain}',
    // The page's messages ride a lane near the bottom of the screen, which on a phone is where the viewer's
    // footer is: a message telling him to tap Share PDF lay on Share PDF. While the viewer is open the lane
    // starts above the footer (watchFooter() measures it; the fallback is the dashboard's phone lane).
    'body:has(#nbd-doc-viewer-overlay.open) #toastContainer{bottom:var(--nbdv-foot,calc(134px + env(safe-area-inset-bottom,0px)))!important}',
  ].join('\n');

  function ensureCss() {
    if (document.getElementById('nbdv-export-css')) return;
    const style = document.createElement('style');
    style.id = 'nbdv-export-css';
    style.textContent = CSS;
    document.head.appendChild(style);
  }

  /** Publish how far the top of the viewer's footer is from the bottom of the screen, whenever that changes. */
  function watchFooter() {
    const foot = document.querySelector('#nbd-doc-viewer-overlay .nbdv-footer');
    if (!foot) return false;
    new ResizeObserver(() => {
      const top = foot.getBoundingClientRect().top;
      if (top > 0) document.documentElement.style.setProperty('--nbdv-foot', (window.innerHeight - top + 12) + 'px');
    }).observe(foot);
    return true;
  }
  if (window._iosApp && typeof ResizeObserver === 'function' && typeof MutationObserver === 'function') {
    ensureCss();
    // The viewer builds its screen the first time it opens, which can be after this file has loaded.
    if (!watchFooter()) {
      const built = new MutationObserver(() => { if (watchFooter()) built.disconnect(); });
      built.observe(document.body, { childList: true });
    }
  }

  /** Keep one line on the viewer's status pill until the returned end() is called (with closing words, or none). */
  function holdStatus(env, text) {
    ensureCss();
    const pill = document.getElementById('nbdv-status');
    if (pill) {
      pill.textContent = text;
      pill.classList.add('nbdv-hold');
    }
    let ended = false;
    return function end(last) {
      if (ended) return;
      ended = true;
      if (pill) pill.classList.remove('nbdv-hold', 'show');
      if (last) env.flash(last);
    };
  }

  /**
   * file-handoff.js. The installed iPhone app puts it on the page at start-up (standalone-compat.js); no bundle
   * names it, so no other platform downloads it. When that start-up request failed it is asked for once more here.
   */
  function handoff() {
    if (window.NBDFileHandoff) return Promise.resolve(window.NBDFileHandoff);
    return new Promise((resolve) => {
      const tag = document.createElement('script');
      tag.src = '/pro/js/file-handoff.js?v=1';
      tag.onload = tag.onerror = () => resolve(window.NBDFileHandoff || null);
      document.head.appendChild(tag);
    });
  }

  /**
   * The PDF for this document: a File; or the document's link, when it is only a link and the file cannot be
   * fetched; or null once a message is on screen (through end()).
   */
  async function prepare(env, H, end) {
    const ctx = env.ctx;
    const html = typeof ctx.html === 'string' ? ctx.html : '';
    // The server's copy, unless something is waiting to be signed here (it was made before any signature drawn
    // in the viewer: the same rule the desktop button follows before it opens the link).
    if (ctx.pdfUrl && html.indexOf('data-nbd-sig=') === -1) {
      if (kept && kept.ctx === ctx && kept.url === ctx.pdfUrl) return kept.file;
      const fetched = await within(FETCH_WAIT_MS, H.fetchFile(ctx.pdfUrl, ctx.filename, PDF_TYPE), null);
      if (fetched) {
        if (env.isCurrent()) kept = { ctx: ctx, url: ctx.pdfUrl, file: fetched };
        return fetched;
      }
      if (!html) return ctx.pdfUrl;
    }
    // Built on the phone. Its progress lines stay off the pill ("Preparing PDF…" is up); when no file comes
    // back, the last thing it said is the reason, and that is shown.
    let said = '';
    const file = await clientPdf(Object.assign({}, env, { flash: (text) => { said = text; } }), true);
    if (!file) end(said);
    return file || null;
  }

  async function trappedPdf(env) {
    // Nothing is prepared for a document that left the screen while this file was being fetched.
    if (busy || !env.isCurrent()) return;
    busy = true;
    const end = holdStatus(env, 'Preparing PDF…');
    let H = null;
    let got = null;
    try {
      // One limit over everything that waits: the share tools, the server's copy, the PDF engine, the build.
      got = await within(PREPARE_WAIT_MS, handoff().then((tools) => {
        H = tools;
        return H ? prepare(env, H, end) : NO_TOOLS;
      }), TOO_LONG);
      if (got === NO_TOOLS) {
        end('PDF unavailable');
        toast('Could not load the PDF tools. Check your connection and try again.', 'error');
        return;
      }
      if (got === TOO_LONG) {
        end('PDF is taking too long');
        toast('The PDF is taking too long to make. Try again in a moment.', 'error');
        // A build that is still going keeps its cover over the page; make sure it cannot swallow taps.
        const cover = building && building.prop && building.prop.overlay;
        if (cover) cover.style.pointerEvents = 'none';
        return;
      }
    } catch (e) {
      // Nothing planned for: say so plainly; never a status that stays, never a silent stop.
      console.error('[NBDDocViewer] PDF could not be prepared:', e);
      end('PDF failed');
      toast('PDF failed: ' + ((e && e.message) || 'unknown'), 'error');
      return;
    } finally {
      busy = false;
      end();
    }
    // Nothing pops up over the CRM once the viewer has been closed or shows another document.
    if (!got || !env.isCurrent()) return;
    const title = env.ctx.title || '';
    if (!env.preview) {
      await H.hand(got, typeof got === 'string' ? { title: title } : { title: title, openUrl: env.ctx.pdfUrl || '' });
      return;
    }
    if (typeof got === 'string') {
      env.flash('Preview not available');
      toast('This PDF can’t be shown here. Tap Share PDF instead.', 'error');
      return;
    }
    // iOS does not focus a button when it is tapped; the sheet gives focus back to whatever held it.
    try { if (env.button && typeof env.button.focus === 'function') env.button.focus(); } catch (_) { /* focus is a nicety */ }
    H.drawPreview = drawPreview;
    await H.hand(got, { preview: true, title: title });
  }

  // ── Preview PDF: the pages, drawn into file-handoff.js's sheet ───────────
  /**
   * NBDFileHandoff.drawPreview(file, area, onClose). Memory is the constraint on a phone, so a page is drawn at
   * the width of the screen (sharpness capped at 2x), only while it is on or near the screen, one page at a time,
   * and the document is let go of when the sheet closes. Rejects when pdf.js cannot load or the first page cannot
   * be drawn: the sheet then shows its own plain line, and its Share PDF button still works.
   */
  async function drawPreview(file, area, onClose) {
    ensureCss();
    const pages = [];
    const watchers = [];
    let closed = false;
    let task = null;

    const release = (p) => {
      p.wanted = false;
      if (!p.canvas) return;
      p.canvas.width = p.canvas.height = 0;   // gives the pixel memory back at once
      p.canvas.remove();
      p.canvas = null;
    };
    const letGo = () => {
      closed = true;
      watchers.forEach((w) => w.disconnect());
      pages.forEach(release);
      if (task) { try { task.destroy(); } catch (_) { /* already gone */ } }
      task = null;
    };
    onClose(letGo);

    const count = document.createElement('p');
    count.className = 'nbdv-pv-count';
    count.setAttribute('role', 'status');
    count.textContent = 'Getting the pages ready…';
    area.textContent = '';
    area.appendChild(count);

    try {
      const lib = await api.pdfjs();
      lib.GlobalWorkerOptions.workerSrc = '/assets/vendor/pdfjs/pdf.worker.min.mjs';
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (closed) return;
      // isEvalSupported off: pdf.js would otherwise try `new Function`, which the CRM's security policy refuses.
      task = lib.getDocument({ data: bytes, isEvalSupported: false });
      const pdf = await task.promise;
      if (closed) return;
      const total = pdf.numPages;

      const paint = async (p) => {
        const page = await pdf.getPage(p.n);
        const flat = page.getViewport({ scale: 1 });
        p.box.style.aspectRatio = flat.width + ' / ' + flat.height;
        const sharp = Math.min(window.devicePixelRatio || 1, MAX_SHARPNESS);
        const px = Math.min((p.box.clientWidth || area.clientWidth || 320) * sharp, MAX_PAGE_PX);
        const view = page.getViewport({ scale: px / flat.width });
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(view.width);
        canvas.height = Math.round(view.height);
        try {
          await page.render({ canvasContext: canvas.getContext('2d'), viewport: view }).promise;
        } catch (e) {
          canvas.width = canvas.height = 0;
          throw e;
        }
        if (typeof page.cleanup === 'function') page.cleanup();
        if (closed || !p.wanted) {   // it scrolled away, or the sheet closed, while it was being drawn
          canvas.width = canvas.height = 0;
          return;
        }
        p.box.textContent = '';
        p.box.appendChild(canvas);
        p.canvas = canvas;
      };

      const first = await pdf.getPage(1);
      const shape = first.getViewport({ scale: 1 });
      const byBox = new Map();
      for (let n = 1; n <= total; n++) {
        const box = document.createElement('div');
        box.className = 'nbdv-pv-page';
        box.setAttribute('role', 'img');
        box.setAttribute('aria-label', 'Page ' + n + ' of ' + total);
        box.style.aspectRatio = shape.width + ' / ' + shape.height;
        area.appendChild(box);
        const p = { n: n, box: box, canvas: null, wanted: n === 1 };
        pages.push(p);
        byBox.set(box, p);
      }
      await paint(pages[0]);   // the first page must draw; a failure here is "the pages can't be shown"
      if (closed) return;
      count.textContent = 'Page 1 of ' + total;

      // One page is drawn at a time, in the order the pages came near the screen.
      let line = Promise.resolve();
      const want = (p) => {
        if (p.wanted) return;
        p.wanted = true;
        line = line.then(() => (closed || !p.wanted || p.canvas ? null : paint(p))).catch(() => {
          if (!closed && p.wanted && !p.canvas) p.box.textContent = 'This page can’t be shown.';
        });
      };
      // Within one screen above or below: drawn. Further away: its canvas is given back.
      const near = new IntersectionObserver((entries) => {
        entries.forEach((entry) => {
          const p = byBox.get(entry.target);
          if (!p || closed) return;
          if (entry.isIntersecting) want(p); else release(p);
        });
      }, { root: area, rootMargin: '100% 0px' });
      // The page crossing the middle of the screen is the one the line names.
      const middle = new IntersectionObserver((entries) => {
        entries.forEach((entry) => {
          const p = byBox.get(entry.target);
          if (p && entry.isIntersecting && !closed) count.textContent = 'Page ' + p.n + ' of ' + total;
        });
      }, { root: area, rootMargin: '-50% 0px -50% 0px' });
      watchers.push(near, middle);
      pages.forEach((p) => { near.observe(p.box); middle.observe(p.box); });
    } catch (e) {
      console.warn('[NBDDocViewer] PDF preview could not be drawn:', e);
      letGo();
      throw e;
    }
  }

  const api = {
    /** The viewer's PDF button(s). Never rejects with something the person should have been told. */
    pdf: (env) => (window._iosApp ? trappedPdf(env) : clientPdf(env, false)),
    /**
     * The viewer closed, or another document opened: let go of the last PDF (the customer's document and file).
     * It is kept only so a second Share PDF of the same open document does not make it again.
     */
    forget: () => { kept = null; },
    /**
     * pdf.js, as the e-sign pages load it (esign-sign.js). The one place it is imported, and only from this
     * lazy file: the service worker stores what the start-up scripts import, and pdf.js must not be among it.
     */
    pdfjs: () => import('/assets/vendor/pdfjs/pdf.min.mjs'),
  };
  window.NBDDocViewerExport = api;
})();

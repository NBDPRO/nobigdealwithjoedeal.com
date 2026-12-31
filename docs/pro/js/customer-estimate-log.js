/**
 * customer-estimate-log.js — estimates made outside the builder, on the
 * customer record (CRM-004, 2026-12-14).
 *
 * Jo's sweep: 15 Est. Sent records listed no estimate; the figures lived only
 * in a PDF in Files, the job value and notes (Eppert NBD-0185, Gilkey
 * NBD-0202). The record's Log Estimate dialog took a type, an amount and a
 * note and saved status Draft, so a sent estimate could not be logged as one.
 *
 * What this adds (no new collection: the same `estimates` doc Log Estimate
 * already writes, with five more fields):
 *   title           'Garage gutter repair' (the heading the customer reads; optional)
 *   estimateNumber  'NBD-2026-0902-EPPE'  (text, up to 40)
 *   estimateDate    'YYYY-MM-DD'          (the date on the estimate)
 *   status          'Draft' | 'Sent' | 'Approved' | 'Rejected' (the viewer's words)
 *   validThrough    'YYYY-MM-DD'          (optional; on or after estimateDate)
 *   sourceDocId / sourceDocName           the PDF in Files it came from (optional)
 * And above the Estimates list: each estimate-looking PDF in Files that no
 * estimate names as its source, with a "Log it" button that opens the dialog
 * with that PDF picked and its number read from the file name.
 *
 * Nothing here sends anything to anyone, and nothing is written until the
 * rep presses Save in the dialog (customer-photo-report-generator.js
 * saveEstimate). Back-filling old records is a separate dry-run script.
 */
(function (root) {
  'use strict';

  const STATUSES = ['Draft', 'Sent', 'Approved', 'Rejected'];
  const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

  function dayOk(s) {
    const m = DAY_RE.exec(String(s || ''));
    if (!m) return false;
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return d.getFullYear() === Number(m[1]) && d.getMonth() === Number(m[2]) - 1 && d.getDate() === Number(m[3]);
  }

  /** PURE: an estimate number read out of a file name, or ''. */
  function guessNumber(name) {
    const m = /\b(NBD-\d{4}-\d{4}-[A-Z0-9]+(?:[-_ ]?R(?:EV)?[-_ ]?\d+)?)\b/i.exec(String(name || ''));
    return m ? m[1].toUpperCase().replace(/[_ ]/g, '-') : '';
  }

  /** PURE: does this Files row look like an estimate or quote PDF? */
  function looksLikeEstimatePdf(doc) {
    if (!doc || doc.deleted || !doc.isPdf) return false;
    const n = String(doc.name || '');
    return /estimate|quote|proposal/i.test(n) || (!!guessNumber(n) && !/invoice|receipt|-I\b|lien|contract|certificate/i.test(n));
  }

  /**
   * PURE: the estimate PDFs in Files that no logged estimate points at (by
   * sourceDocId, or by the number in the file name).
   */
  function unloggedEstimatePdfs(docs, estimates) {
    const ests = (Array.isArray(estimates) ? estimates : []).filter((e) => e && !e.deleted);
    const ids = new Set(ests.map((e) => e.sourceDocId).filter(Boolean).map(String));
    const nums = new Set(ests.map((e) => String(e.estimateNumber || '').toUpperCase()).filter(Boolean));
    return (Array.isArray(docs) ? docs : []).filter((d) => {
      if (!looksLikeEstimatePdf(d)) return false;
      if (ids.has(String(d.id))) return false;
      const g = guessNumber(d.name);
      return !(g && nums.has(g));
    });
  }

  /**
   * PURE: the dialog's values → { value } (the extra fields to save) | { error, focus }.
   * v = { title, number, date, status, validThrough, sourceDocId, sourceDocName }.
   */
  function normalizeLog(v) {
    const x = v || {};
    const out = {};
    // Blank = no title key, so the save keeps its own fallback.
    const title = String(x.title || '').replace(/\s+/g, ' ').trim().slice(0, 120);
    if (title) out.title = title;
    const number = String(x.number || '').trim().slice(0, 40);
    if (number) out.estimateNumber = number;
    const date = String(x.date || '').trim();
    if (date) {
      if (!dayOk(date)) return { error: 'Estimate date isn’t a real date.', focus: 'estimateDate' };
      out.estimateDate = date;
    }
    const st = String(x.status || 'Draft').trim();
    if (STATUSES.indexOf(st) < 0) return { error: 'Pick a status.', focus: 'estimateStatus' };
    out.status = st;
    const vt = String(x.validThrough || '').trim();
    if (vt) {
      if (!dayOk(vt)) return { error: 'Valid through isn’t a real date.', focus: 'estimateValidThrough' };
      if (date && vt < date) return { error: 'Valid through is before the estimate date.', focus: 'estimateValidThrough' };
      out.validThrough = vt;
    }
    const sid = String(x.sourceDocId || '').trim();
    if (sid) {
      out.sourceDocId = sid.slice(0, 200);
      out.sourceDocName = String(x.sourceDocName || '').trim().slice(0, 200);
    }
    return { value: out };
  }

  /**
   * PURE: where an estimate stands with the customer, in the words of what the record shows. Nothing writes
   * `status` when an estimate is shared or signed, so a signed one still read "Draft" (2026-12-31). A status the
   * rep picked (Sent, Approved, Rejected) stays, and only a signature beats it.
   */
  function statusWord(est) {
    const e = est || {};
    const typed = String(e.status || '').trim();
    const own = typed && typed.toLowerCase() !== 'draft';
    if (typed.toLowerCase() === 'rejected') return typed;
    if (e.signatureStatus === 'signed' || (e.signedPrice && Number(e.signedPrice.totalCents) > 0)) return 'Signed';
    if (own) return typed;
    if (e.customerHidden === true) return 'Draft';
    if (e.signatureStatus === 'sent' || e.signatureStatus === 'viewed') return 'Out for signature';
    if (e.signatureStatus === 'declined') return 'Declined';
    return e.sharedWithHomeowner === true || e.sentAt || e.signatureStatus === 'expired' ? 'Shared' : 'Draft';
  }

  /** PURE: the small line under an estimate's title: "# · Sent · Valid through 1/15/2027 · From a PDF". */
  function metaLine(est) {
    const e = est || {};
    const bits = [];
    if (e.estimateNumber) bits.push('#' + e.estimateNumber);
    if (e.status || statusWord(e) !== 'Draft') bits.push(statusWord(e));
    if (e.validThrough && dayOk(e.validThrough)) {
      const p = e.validThrough.split('-').map(Number);
      bits.push('Valid through ' + new Date(p[0], p[1] - 1, p[2]).toLocaleDateString());
    }
    if (e.sourceDocId) bits.push('From a PDF in Files');
    return bits.join(' · ');
  }

  /**
   * PURE: "Estimate sent · 12/14/2026 · $12,345.67" for an estimate that was emailed for signature (SP-07),
   * or '' when it was not. Reads only the two fields the builder writes at send time: signatureSentAt (a
   * Firestore timestamp or a Date) and signatureSentCents (whole cents, an integer above zero). Anything else
   * (no stamp, a pending timestamp, 0, a fraction, text) is no line, never a guess. The money is built from
   * whole cents, not floats.
   */
  function sentLine(est) {
    const e = est || {};
    const at = e.signatureSentAt;
    let d = null;
    if (at instanceof Date) d = at;
    else if (at && typeof at.toDate === 'function') { try { d = at.toDate(); } catch (_) { d = null; } }
    if (!(d instanceof Date) || isNaN(d.getTime())) return '';
    const cents = e.signatureSentCents;
    if (typeof cents !== 'number' || !Number.isInteger(cents) || cents <= 0) return '';
    const dollars = String(Math.floor(cents / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    const rest = cents % 100;
    return 'Estimate sent · ' + d.toLocaleDateString() + ' · $' + dollars + (rest ? '.' + String(rest).padStart(2, '0') : '');
  }

  // ── DOM (customer.html only) ───────────────────────────────────────
  function $(id) { return root.document ? root.document.getElementById(id) : null; }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

  /** Fill the PDF picker with this lead's PDFs; preselect `docId`. */
  function fillPdfPicker(docId) {
    const sel = $('estimateSourceDoc');
    if (!sel) return;
    const pdfs = (root._customerDocs || []).filter((d) => d && d.isPdf && !d.deleted);
    sel.innerHTML = '<option value="">None</option>' + pdfs.map((d) =>
      '<option value="' + esc(d.id) + '"' + (String(d.id) === String(docId || '') ? ' selected' : '') + '>' + esc(d.name) + '</option>').join('');
  }

  /** Reset the extra fields when the dialog opens (prefill from a PDF when given). */
  function resetForm(prefill) {
    const p = prefill || {};
    const set = (id, v) => { const el = $(id); if (el) el.value = v; };
    set('estimateTitle', p.title || '');
    set('estimateNumber', p.number || '');
    set('estimateDate', p.date || '');
    set('estimateStatus', p.status || 'Draft');
    set('estimateValidThrough', '');
    fillPdfPicker(p.docId || '');
  }

  /** Read the extra fields → normalizeLog result. */
  function readForm() {
    const v = (id) => { const el = $(id); return el ? el.value : ''; };
    const sel = $('estimateSourceDoc');
    const opt = sel && sel.selectedIndex >= 0 ? sel.options[sel.selectedIndex] : null;
    return normalizeLog({
      title: v('estimateTitle'), number: v('estimateNumber'), date: v('estimateDate'), status: v('estimateStatus') || 'Draft',
      validThrough: v('estimateValidThrough'), sourceDocId: v('estimateSourceDoc'),
      sourceDocName: opt && opt.value ? opt.textContent : '',
    });
  }

  /** Paint the "PDF in Files, not logged" strip above the Estimates list. */
  // `estimates` overrides the page's list (an empty lead passes [] before
  // the globals are reset).
  function renderUnlogged(estimates) {
    const list = $('estimateList');
    if (!list || !root.document) return;
    let strip = $('estimateUnlogged');
    const rows = unloggedEstimatePdfs(root._customerDocs || [], Array.isArray(estimates) ? estimates : (root._customerEstimates || []));
    if (!rows.length) { if (strip) strip.remove(); return; }
    if (!strip) {
      strip = root.document.createElement('div');
      strip.id = 'estimateUnlogged';
      strip.className = 'nlf';
      list.parentNode.insertBefore(strip, list);
    }
    strip.innerHTML = rows.slice(0, 5).map((d) =>
      '<div class="nlf-row nlf-warn">Estimate PDF in Files, not logged: ' + esc(d.name)
      + ' <button type="button" class="doc-btn" data-est-log-pdf="' + esc(d.id) + '">Log it</button></div>').join('');
  }

  function openFromPdf(docId) {
    const d = (root._customerDocs || []).find((x) => String(x.id) === String(docId));
    if (typeof root.openEstimateModal !== 'function') return;
    root.openEstimateModal();
    const dt = d && d.date instanceof Date && !isNaN(d.date.getTime()) ? d.date : null;
    const ymd = dt ? dt.getFullYear() + '-' + String(dt.getMonth() + 1).padStart(2, '0') + '-' + String(dt.getDate()).padStart(2, '0') : '';
    resetForm({ number: d ? guessNumber(d.name) : '', date: ymd, status: 'Sent', docId: docId });
  }

  if (root.document && typeof root.document.addEventListener === 'function') {
    root.document.addEventListener('click', (e) => {
      const t = e.target && e.target.closest && e.target.closest('[data-est-log-pdf]');
      if (!t) return;
      e.preventDefault();
      openFromPdf(t.getAttribute('data-est-log-pdf'));
    });
  }

  const api = { STATUSES, guessNumber, looksLikeEstimatePdf, unloggedEstimatePdfs, normalizeLog, metaLine, statusWord, sentLine, resetForm, readForm, renderUnlogged, openFromPdf };
  if (root && root.document) root.NBDEstimateLog = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);

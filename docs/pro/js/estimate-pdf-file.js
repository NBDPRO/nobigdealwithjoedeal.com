/**
 * estimate-pdf-file.js — files the estimate PDF a person exports in the
 * customer's Files (J-135 A5, 2026-12-30). Loaded on first use by
 * window.exportCustomerEstimate (customer-bootstrap.module.js).
 *
 *   NBDEstimatePdfFile.file({ pdf, blank, draw, est, leadId, filename }) -> 'saved' | 'same' | 'failed'
 *     pdf      the jsPDF that was just exported
 *     blank    () => a new jsPDF of the same size
 *     draw     (pdf, now) => draws the same estimate, dated `now` where the estimate has no date of its own
 *   NBDEstimatePdfFile.said(result) -> the toast
 *
 * One row per version. Exporting an unchanged estimate again adds nothing: the
 * paper is drawn a second time with the clock stopped, and that drawing's
 * SHA-256 is its fingerprint, so the day it was exported does not count. A
 * changed estimate is filed beside the earlier one, as _v2, _v3: a version the
 * customer may already have is never replaced.
 *
 * The row is private. It reaches the customer's page only when someone shares
 * it, like every other file (functions/portal-doc-policy.js).
 */
(function (root) {
  'use strict';

  var STOPPED = new Date(2000, 0, 1, 12);
  var busy = Promise.resolve();   // one at a time: a double tap must not file two

  async function sha256(buf) {
    var sum = await root.crypto.subtle.digest('SHA-256', buf);
    return Array.from(new Uint8Array(sum)).map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
  }

  async function fingerprint(o) {
    var copy = o.blank();
    copy.setCreationDate(STOPPED);
    copy.setFileId('00000000000000000000000000000000');
    o.draw(copy, STOPPED);
    return sha256(copy.output('arraybuffer'));
  }

  async function fileOne(o) {
    var w = root, uid = w.auth && w.auth.currentUser && w.auth.currentUser.uid;
    if (!uid || !o.leadId || !o.est || !o.est.id) throw new Error('not signed in, or no customer');
    var sha = await fingerprint(o);
    var rows = w.collection(w.db, 'leads', o.leadId, 'documents');
    var had = (await w.getDocs(w.query(rows, w.where('exportedEstimateId', '==', o.est.id)))).docs.map(function (d) { return d.data(); });
    if (had.some(function (d) { return d.deleted !== true && d.contentSha === sha; })) return 'same';

    var name = String(o.filename || 'Estimate.pdf').replace(/[^A-Za-z0-9._-]+/g, '_').slice(-100);
    if (had.length) name = name.replace(/\.pdf$/i, '') + '_v' + (had.length + 1) + '.pdf';
    var blob = o.pdf.output('blob');
    var path = 'docs/' + uid + '/' + o.leadId + '/' + Date.now() + '_' + name;
    var ref = w.ref(w.storage, path);
    await w.uploadBytes(ref, blob, { contentType: 'application/pdf' });
    var url = await w.getDownloadURL(ref);
    await w.addDoc(rows, {
      name: name, url: url, type: 'application/pdf', size: blob.size,
      uploadedAt: w.serverTimestamp(), uploadedBy: uid,
      source: 'estimate_export', storagePath: path, exportedEstimateId: o.est.id, contentSha: sha
    });
    if (w.NBDCustomerDocs) await Promise.resolve(w.NBDCustomerDocs.refresh()).catch(function () {});
    return 'saved';
  }

  function file(o) {
    var run = busy.then(function () { return fileOne(o); }).catch(function (e) {
      console.warn('[estimate-pdf-file] not filed:', e && e.message);
      return 'failed';
    });
    busy = run;
    return run;
  }

  function said(result) {
    if (result === 'saved') return ['Estimate PDF exported and saved in Files', 'ok'];
    if (result === 'same') return ['Estimate PDF exported. This version is already in Files.', 'ok'];
    return ['Estimate PDF exported, but it was not saved in Files. Add it there by hand.', 'warning'];
  }

  var api = { file: file, said: said };
  root.NBDEstimatePdfFile = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);

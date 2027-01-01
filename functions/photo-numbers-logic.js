/**
 * photo-numbers-logic.js: photo numbers and the one shared set (J-128 C7, 2026-12-30, flag photoNumbers, off).
 *
 * Every photo on a job has an internal number that never changes ("Internal #57"). A photo shared with anyone outside
 * also has a shared number that counts up from 1 ("Shared #7"). There is one shared set per JOB: the homeowner's page,
 * photo reports, insurance papers and packets all show that job's same photos with the same shared numbers. A customer
 * with two jobs has two sets, each counting from 1.
 *
 * The numbers live in one record per job, leads/{leadId}/photoSets/{jobId}, which only the server writes (functions/photo-set.js):
 *   { v, nextNo, nextShared, usedAt?, orders?, photos: { [photoId]: { n, s?, on?, at?, off?, gone? } } }
 *     n internal number   s shared number   on shared now   at first shared   off last taken back   gone deleted or moved
 *     v goes up by one each time the shared set changes
 *     usedAt when a paper or a customer first showed these numbers   orders how many times the first order was set by hand
 * A number is never given to another photo. The same photo shared again gets its own shared number back, so a paper
 * already out still points at the right picture. Only before anyone outside has seen them (no usedAt) can the shared
 * numbers be put in an order somebody chose: reorder().
 *
 * Pure. The browser reads docs/pro/js/photo-numbers-logic.js and the server functions/photo-numbers-logic.js: the same
 * file twice, held equal by tests/photo-numbers-2026-12-30.test.js.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  else root.NBDPhotoNumbersLogic = api;
})(typeof window !== 'undefined' ? window : this, function () {
  'use strict';

  function ms(t) {
    if (!t) return 0;
    if (typeof t.toMillis === 'function') return t.toMillis();
    if (typeof t.seconds === 'number') return t.seconds * 1000;
    if (typeof t.getTime === 'function') return t.getTime() || 0;
    var n = typeof t === 'number' ? t : Date.parse(t);
    return isFinite(n) ? n : 0;
  }

  /**
   * Is this photo in the shared set? A photo the homeowner sent shows on their own page by itself, but nobody else
   * outside sees it until someone here shares it (sharedSet).
   */
  function isShared(p) {
    if (!p || p.deleted === true || p.deletedAt || p.sharedWithHomeowner !== true) return false;
    return p.source === 'homeowner' ? p.sharedSet === true : true;
  }

  var JOB_ID = /^[A-Za-z0-9_-]{1,128}$/;
  /** The customer's current job. A customer whose first job has no record yet has 'j1', the id it will get (functions/jobs-logic.js). */
  function homeJob(lead) {
    var j = lead && lead.activeJobId;
    return typeof j === 'string' && JOB_ID.test(j) ? j : 'j1';
  }
  /**
   * Which job a photo belongs to: the one written on it, else the one it is already numbered in, else the current one. A
   * photo keeps its job, and so its numbers, when the customer's current job changes. known: this customer's job ids, so
   * a photo moved here from another customer does not bring that customer's job id along.
   */
  function jobOf(p, sets, home, known) {
    if (typeof p.jobId === 'string' && JOB_ID.test(p.jobId) && (p.jobId === home || !known || known.indexOf(p.jobId) !== -1)) return p.jobId;
    var in_ = Object.keys(sets || {}).filter(function (j) { var r = (sets[j].photos || {})[p.id]; return r && !r.gone; });
    return in_.length ? in_[0] : home;
  }

  /** The words that go outside with a shared photo, the same on every page and paper: the ones for the homeowner, else the photo's own description. */
  function caption(p) { return String((p && (p.homeownerCaption || p.description)) || '').trim(); }

  /** What a tap on Share (on true) or Stop sharing writes on the photo. A homeowner's own photo stays on their page. */
  function sharePatch(p, on) {
    return p && p.source === 'homeowner' ? { sharedSet: on === true } : { sharedWithHomeowner: on === true };
  }

  var uploadedMs = function (p) { return ms(p.createdAt) || ms(p.uploadedAt) || ms(p.date) || ms(p.capturedAt); };
  function byUpload(a, b) {
    return uploadedMs(a) - uploadedMs(b)
      || String(a.filename || a.name || '').localeCompare(String(b.filename || b.name || ''), 'en', { numeric: true })
      || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  }

  /**
   * The record as it should be, from the record as it is and every photo on the customer now. Works from what is true
   * now and not from what just happened, so it can run twice, late or out of order.
   * → { set, changed, changes: [{ what: 'shared' | 'taken back' | 'deleted', id, n, s }] }
   */
  function plan(was, photos, nowMs) {
    var w = was || {}, rows = {}, here = {}, changes = [], changed = false, topN = 0, topS = 0;
    Object.keys(w.photos || {}).forEach(function (id) {
      rows[id] = Object.assign({}, w.photos[id]);
      topN = Math.max(topN, rows[id].n || 0); topS = Math.max(topS, rows[id].s || 0);
    });
    var nextNo = Math.max(topN + 1, w.nextNo || 1), nextShared = Math.max(topS + 1, w.nextShared || 1);
    var list = (photos || []).filter(function (p) { return p && p.id; });
    list.forEach(function (p) { here[p.id] = p; });

    list.filter(function (p) { return !rows[p.id]; }).sort(byUpload).forEach(function (p) { rows[p.id] = { n: nextNo++ }; changed = true; });
    list.filter(function (p) { return isShared(p) && !rows[p.id].on; }).sort(function (a, b) { return rows[a.id].n - rows[b.id].n; }).forEach(function (p) {
      var r = rows[p.id];
      if (!r.s) { r.s = nextShared++; r.at = nowMs; }
      r.on = true; delete r.off;
      changes.push({ what: 'shared', id: p.id, n: r.n, s: r.s });
    });
    Object.keys(rows).forEach(function (id) {
      var r = rows[id], p = here[id];
      if (r.on && !isShared(p)) {
        delete r.on; r.off = nowMs;
        changes.push({ what: p ? 'taken back' : 'deleted', id: id, n: r.n, s: r.s });
      }
      if (!p && !r.gone) { r.gone = true; changed = true; }
      else if (p && r.gone) { delete r.gone; changed = true; }
    });
    return {
      set: Object.assign({}, w, { v: (w.v || 0) + (changes.length ? 1 : 0), nextNo: nextNo, nextShared: nextShared, photos: rows }),
      changed: changed || changes.length > 0, changes: changes,
    };
  }

  /**
   * Put a job's shared photos in the order somebody chose, 1, 2, 3. ids: every photo shared now, once, in that order.
   * Only before anyone outside has seen the numbers. A number taken back before then was never seen, so it goes too.
   * → { set, changes } or { why: 'used' | 'changed' }
   */
  function reorder(was, ids, nowMs) {
    var w = was || {}, rows = {}, on = Object.keys(w.photos || {}).filter(function (id) { return w.photos[id].on; });
    if (w.usedAt) return { why: 'used' };
    if (!on.length || !Array.isArray(ids) || ids.length !== on.length || on.some(function (id) { return ids.indexOf(id) === -1; })) return { why: 'changed' };
    Object.keys(w.photos).forEach(function (id) {
      rows[id] = Object.assign({}, w.photos[id]);
      if (rows[id].on) rows[id].s = ids.indexOf(id) + 1; else { delete rows[id].s; delete rows[id].at; delete rows[id].off; }
    });
    return {
      set: Object.assign({}, w, { v: (w.v || 0) + 1, nextShared: ids.length + 1, orders: (w.orders || 0) + 1, orderedAt: nowMs, photos: rows }),
      changes: ids.map(function (id, i) { return { what: 'put in order', id: id, n: rows[id].n, s: i + 1 }; }),
    };
  }

  /**
   * A list somebody pasted (one photo a line, such as rows copied from a spreadsheet) read against the photos shared
   * now. photos: [{ id, filename, n }]. A line names a photo by its file name, its record id or "Internal 57", alone
   * or as one cell of the row. A first line that names none is taken for the headings.
   * → { ids, bad: [{ line, text, why: 'unknown' | 'twice' | 'two' }], missing: [photos no line names] }
   */
  function readList(text, photos) {
    var out = { ids: [], bad: [], missing: [] }, low = function (v) { return String(v || '').trim().toLowerCase(); }, stem = function (v) { return low(v).replace(/\.[a-z0-9]{2,5}$/, ''); };
    String(text || '').split(/\r?\n/).forEach(function (raw, i) {
      if (!raw.trim()) return;
      var cells = raw.split(/[\t,;]/).map(function (c) { return c.trim().replace(/^"|"$/g, '').trim(); }).filter(Boolean), hits = [];
      var add = function (p) { if (hits.indexOf(p) === -1) hits.push(p); };
      [function (p, c) { return p.id === c || (p.filename && low(p.filename) === low(c)); },
        function (p, c) { return p.filename && stem(p.filename) === low(c); },
        function (p, c) { var m = /^internal\s*#?\s*(\d{1,6})$/i.exec(c); return !!m && Number(m[1]) === p.n; }].forEach(function (same) {
        if (!hits.length) photos.forEach(function (p) { if (cells.some(function (c) { return same(p, c); })) add(p); });
      });
      if (!hits.length) { if (out.ids.length || out.bad.length || i) out.bad.push({ line: i + 1, text: raw.trim().slice(0, 80), why: 'unknown' }); return; }
      if (hits.length > 1) { out.bad.push({ line: i + 1, text: raw.trim().slice(0, 80), why: 'two' }); return; }
      if (out.ids.indexOf(hits[0].id) !== -1) { out.bad.push({ line: i + 1, text: raw.trim().slice(0, 80), why: 'twice' }); return; }
      out.ids.push(hits[0].id);
    });
    out.missing = photos.filter(function (p) { return out.ids.indexOf(p.id) === -1; });
    return out;
  }

  /** The shared numbers in use now, lowest first. */
  function numbers(set) {
    var rows = (set && set.photos) || {};
    return Object.keys(rows).filter(function (id) { return rows[id].on; }).map(function (id) { return rows[id].s; }).sort(function (a, b) { return a - b; });
  }

  /** [1,2,3,4,7,9] → "1 to 4, 7 and 9" */
  function say(nums) {
    var out = [], a = nums.slice().sort(function (x, y) { return x - y; });
    for (var i = 0; i < a.length; i++) {
      var j = i;
      while (a[j + 1] === a[j] + 1) j++;
      if (j - i >= 2) { out.push(a[i] + ' to ' + a[j]); i = j; } else out.push(String(a[i]));
    }
    return out.length > 1 ? out.slice(0, -1).join(', ') + ' and ' + out[out.length - 1] : (out[0] || '');
  }

  /** What a paper says about the photos on it: which shared photos, out of how many, and what the whole set is. */
  function paperLine(used, all) {
    var u = used.filter(function (n, i) { return used.indexOf(n) === i; });
    if (!u.length) return { line: '', full: '' };
    if (u.length >= all.length) return { line: all.length === 1 ? 'The one shared photo.' : 'All ' + all.length + ' photos in the shared set.', full: '' };
    return { line: 'Shared photo' + (u.length === 1 ? ' ' : 's ') + say(u) + ' of ' + all.length + '.', full: 'The full shared set is photos ' + say(all) + '.' };
  }

  /**
   * Papers made before their job's shared set last changed, newest first, and what is different. paper: { jobId, v, nums,
   * set, at, ... } (functions/photo-set.js recordPaper). sets: { [jobId]: that job's record }.
   */
  function outOfDate(papers, sets) {
    return (papers || []).map(function (p) {
      if (!p) return null;
      var now = numbers((sets || {})[p.jobId]), then = p.set || [], added = now.filter(function (n) { return then.indexOf(n) === -1; });
      var takenBack = then.filter(function (n) { return now.indexOf(n) === -1; });
      if (!added.length && !takenBack.length) return null;     // shared and taken back again: nothing is different
      return Object.assign({}, p, { added: added, takenBack: takenBack, shows: takenBack.filter(function (n) { return (p.nums || []).indexOf(n) !== -1; }) });
    }).filter(Boolean).sort(function (a, b) { return ms(b.at) - ms(a.at); });
  }

  /** Does this photo answer the search box? A number finds either number; anything else looks in the file name. */
  function found(q, row, filename) {
    var t = String(q || '').trim().toLowerCase();
    if (!t) return true;
    var num = /^(?:photo|internal|shared)?\s*#?\s*(\d{1,6})$/.exec(t), r = row || {};
    if (num) {
      var n = Number(num[1]);
      if ((!/^shared/.test(t) && r.n === n) || (!/^internal/.test(t) && r.on && r.s === n)) return true;
    }
    return String(filename || '').toLowerCase().indexOf(t) !== -1;
  }

  return { ms: ms, homeJob: homeJob, jobOf: jobOf, caption: caption, isShared: isShared, sharePatch: sharePatch, plan: plan, reorder: reorder, readList: readList, numbers: numbers, say: say, paperLine: paperLine, outOfDate: outOfDate, found: found };
});

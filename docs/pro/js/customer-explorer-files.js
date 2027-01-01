/**
 * customer-explorer-files.js: the file lists of the File Explorer (J-132, flag customerFileExplorer, off; 2026-12-30).
 * Fetched and mounted by js/customer-explorer.js; look: css/customer-explorer.css.
 *
 *   All Files            everything on this customer, newest first
 *   Shared on Portal     what the homeowner's portal can show today
 *   Needs Action         papers waiting on somebody
 *   Documents            Internal, Shared, Reports and Notes: the same records seen four ways. The folder a file is in
 *                        is worked out when the page is read. Nothing is stored for it and no file moves.
 *
 *   Photos               every photo as a grid or a list, filtered by when, where, damage and tag, and the shared set
 *
 *   Calls                every call and recording: what was said, promised and written down, and the audio
 *
 *   Search               one field over every list: names, captions, notes, call summaries and transcripts. It looks through
 *                        the whole folder, not only the rows drawn, and each hit says where the words were found.
 *
 * Calls, recordings and transcripts are for the team only. No list, preview or button here can share one: they carry no
 * switch at all, and neither does anything that reads them. The audio is fetched when Play is pressed, never before.
 *
 * Photo numbers are not made here. With js/photo-numbers.js on the page (flag photoNumbers, its own switch) a photo
 * reads "Internal #57" and "Shared #7", in its words; without it no number is shown at all.
 *
 * Every row says INTERNAL or SHARED in words. The word follows the server's own rules (functions/portal.js,
 * functions/portal-doc-policy.js), not only the share switch: a carrier supplement stays internal whatever its switch says.
 *
 * Sharing goes through the page's own function for that kind of file, one file at a time, after a question that names
 * it: askFirst() below stands in front of every such button on the page while File Explorer is on. It sends nothing.
 *
 * A customer's own folders (Permits, HOA) go under Documents. A folder is a name in leads/{id}/explorerFolders, and
 * putting a file in one writes one line in leads/{id}/explorerPlaces: the file, its path and who can see it do not
 * change. Only making, naming and moving write anything. Rules: firestore.rules, "FILE EXPLORER FOLDERS".
 *
 * It reads what the page has loaded (window._customerDocs, _allPhotos, _customerEstimates) plus three lists the page
 * draws without keeping: notes, signature requests and saved reports. Calls come from js/customer-calls.js, which has
 * already read them the way its rules allow; recordings made here are read once.
 *
 * window.NBDExplorerFiles = { mount, unmount, show, refresh, counts, pop, openFile, folders, newFolder, rename }. The rules at the top are pure and
 * exported for tests/customer-file-explorer-2026-12-30.test.js.
 */
(function () {
  'use strict';
  var PAGE = 60;                                  // rows drawn at a time; "Show more" adds as many again
  var LINK = /\/report\/[A-Za-z0-9_-]{10,128}$/;  // functions/portal-booking.js sharedReportRows
  var REPORT_TYPES = /^(inspection|inspection_report|inspectionHomeowner|inspectionInsurance|customer_report|before_after_report|supplement|supplement_request|roof_check_report)$/;

  // ── pure rules ────────────────────────────────────────────────────────
  function ms(v) {
    if (!v) return 0;
    if (typeof v.toMillis === 'function') return v.toMillis();
    if (typeof v.toDate === 'function') return v.toDate().getTime();
    if (typeof v.seconds === 'number') return v.seconds * 1000;
    var t = new Date(v).getTime();
    return isNaN(t) ? 0 : t;
  }
  /** A report's no-login link that is on: the portal lists it too (sharedReportRows). */
  function linkOn(d, now) { return !d.legacy && LINK.test(d.shareUrl || '') && ms(d.shareEnds) > now; }
  /** What a paper is waiting for, in words, or ''. d: a row of customer-documents.js normalize(). */
  function docNeeds(d, now) {
    if (d.signedSaveFailed) return 'Signed copy was not saved. Send a new signing link.';
    if (d.heldPaper) return 'Signed on an out-of-date copy. Make a new one to sign.';
    if (d.companyNext) return 'Your signature is next';
    if (d.status === 'wet_signed_uploaded') return 'Paper copy not certified yet';
    if (d.signed) return '';
    if (d.link && d.link.state === 'out') return d.link.expiresAtMs < now ? 'Signing link ran out' : 'Waiting for the customer to sign';
    return d.status === 'sent' ? 'Waiting for the customer to sign' : '';
  }
  function docItem(d, now) {
    var on = d.homeownerShareable && d.sharedWithHomeowner === true, live = linkOn(d, now);
    return {
      key: 'doc:' + d.id, id: d.id, kind: 'doc', src: d, name: d.name, date: ms(d.date),
      what: d.source === 'photo_report' ? 'Photo report' : d.typeName || (d.generated ? 'Document' : 'Uploaded file'),
      report: d.source === 'photo_report' || REPORT_TYPES.test(d.docType || ''),
      shared: !!(on || live), via: on ? 'switch' : live ? 'link' : '',
      can: !!d.homeownerShareable,
      why: d.homeownerShareable ? '' : d.legacy ? 'This file is in the old file list, which the customer portal can’t show.'
        : d.url || d.htmlPath || d.pdfPath ? 'This kind of document always stays internal.' : 'There is no file here to show yet.',
      needs: docNeeds(d, now), signed: !!d.signed
    };
  }
  var ENV = { draft: 'Not sent for signature yet', sent: 'Waiting for the customer to sign', viewed: 'Opened, not signed yet', declined: 'The customer said no', expired: 'Signing link ran out' };
  /** A PDF sent out for signature. The portal shows the signed copy by itself, so there is nothing to switch. */
  function envItem(e) {
    var done = e.status === 'completed' && !!e.signedPath;
    return {
      key: 'env:' + e.id, id: e.id, kind: 'env', src: e, name: e.title || 'Document', what: 'Sent for signature', date: ms(e.signedAt || e.sentAt || e.createdAt),
      report: false, shared: done, via: done ? 'signed' : '', can: false, needs: ENV[e.status] || '', signed: done,
      why: done ? 'The customer signed this, so their portal shows it.' : 'Their portal shows it once it is signed.'
    };
  }
  function reportItem(r) {
    return { key: 'rep:' + r.id, id: r.id, kind: 'report', src: r, name: r.title || r.type || 'Report', what: 'Saved report', date: ms(r.date), report: true, shared: false, via: '', can: false, needs: '', why: 'Saved reports stay internal.' };
  }
  function noteItem(n) {
    var t = String(n.text || '').replace(/\s+/g, ' ').trim();
    return { key: 'note:' + n.id, id: n.id, kind: 'note', src: n, name: t.length > 90 ? t.slice(0, 88).trim() + '…' : t || 'Empty note', what: 'Note', date: ms(n.createdAt), report: false, shared: false, via: '', can: false, needs: '', why: 'Notes are only for your team.' };
  }
  function photoItem(p) {
    return { key: 'photo:' + p.id, id: p.id, kind: 'photo', src: p, name: p.description || p.location || 'Photo', what: [p.phase, p.location].filter(Boolean).join(' · ') || 'Photo', date: ms(p.date || p.uploadedAt), report: false, shared: p.sharedWithHomeowner === true, via: p.sharedWithHomeowner === true ? 'switch' : '', can: true, needs: '', why: '' };
  }
  /** pages/photo-review.js isReviewed: somebody has looked at it. p: the photo's own record. */
  function photoSorted(p) { return p.phaseSource === 'stage' ? !!(p.phase && p.location) : !!p.phase; }
  /** One line for all the photos nobody has sorted yet, not one each. */
  function sortItem(n, date) { return { key: 'sort:photos', id: 'photos', kind: 'sort', src: {}, name: n + (n === 1 ? ' photo' : ' photos') + ' to sort', what: 'Photos', date: date, report: false, shared: false, via: '', can: false, needs: 'Not sorted yet', why: '' }; }
  /** What a photo can be filtered by, as the words on it. */
  var CUTS = [['phase', 'When', 'Any time'], ['location', 'Where', 'Anywhere'], ['damageType', 'Damage', 'Any damage'], ['tags', 'Tag', 'Any tag']];
  function words(p, field) { var v = p[field]; return (Array.isArray(v) ? v : [v]).map(function (t) { return String(t == null ? '' : t).trim(); }).filter(Boolean); }
  function passes(p, cut) { return CUTS.every(function (c) { return !cut[c[0]] || words(p, c[0]).indexOf(cut[c[0]]) !== -1; }); }
  /** functions/portal.js isSharedEstimate. */
  function estimateOut(e) { return e.sharedWithHomeowner === true || /^(sent|viewed|signed|declined|expired)$/.test(e.signatureStatus || '') || !!e.sentAt; }
  function estimateItem(e, name) {
    var out = estimateOut(e);
    return { key: 'est:' + e.id, id: e.id, kind: 'estimate', src: e, name: name || e.title || 'Estimate', what: 'Estimate', date: ms(e.createdAt), report: false, shared: out, via: out ? 'sent' : '', can: false, needs: '', why: out ? 'The customer can open this estimate.' : 'An estimate is shared from Estimates.' };
  }
  function digits(p) { var t = String(p || '').replace(/\D/g, '').slice(-10); return t.length === 10 ? '(' + t.slice(0, 3) + ') ' + t.slice(3, 6) + '-' + t.slice(6) : ''; }
  /** A call kept by customer-calls.js: one from the company's own phone (_kind 'phone'), or one Thursday answered. */
  function callItem(c) {
    var own = c._kind === 'phone', ex = c.extraction || {}, id = own ? 'phone:' + c._id : c.callId || String(c._id || '').replace(/^bland_calls__/, '');
    var due = c.handledAtMs ? '' : c.followUpDate ? 'Follow up ' + dayText(c.followUpDate) : own && c.urgent ? 'Urgent' : '';
    return {
      key: 'call:' + id, id: id, kind: 'call', src: c, date: own ? Number(c.startedAtMs) || 0 : ms(c.startedAt) || ms(c.createdAt),
      name: (own ? c.contactName || digits(c.phoneDigits) : ex.caller_name || c.callerName || digits(c.from)) || 'Unknown caller',
      what: !own ? 'Call Thursday answered' : c.direction === 'outbound' ? 'Outgoing call' : c.direction === 'inbound' ? 'Incoming call' : 'Phone call',
      report: false, shared: false, via: '', can: false, why: 'Calls stay with your team. They can’t be shared.',
      needs: !own && c.route && c.route.action === 'possible_match' ? 'Check this call is theirs' : due,
      said: String((own ? c.summary : c.issue || (c.call && c.call.summary)) || ''), text: String((own ? c.transcript : c.call && c.call.transcript) || ''),
      promises: (Array.isArray(c.promises) ? c.promises : []).map(function (p) { return { who: p.who === 'jo' ? 'You' : 'They', text: String(p.text || ''), due: p.due || '' }; }),
      secs: Number(c.durationSec) || 0, audio: !!(own ? c.storagePath : c.recordingPath)
    };
  }
  var REC = { transcribing: 'Being written down', analyzing: 'Notes are being written', failed: 'Could not be processed', quarantined_consent: 'Held back: no consent on the recording' };
  /** leads/{id}/recordings: a call recorded or uploaded on this page, with the notes made from it. */
  function recItem(r) {
    var sum = r.summary || {}, done = r.status === 'complete', held = r.status === 'quarantined_consent';
    return {
      key: 'rec:' + r.id, id: r.id, kind: 'rec', src: r, name: 'Recorded call', what: 'Recording', date: ms(r.recordedAt),
      report: false, shared: false, via: '', can: false, why: 'Recordings stay with your team. They can’t be shared.', needs: r.status === 'failed' || held ? REC[r.status] : '', state: REC[r.status] || '',
      said: done ? String(sum.overview || '') : '', secs: Number(r.audioDurationSec) || 0, audio: !!r.audioPath && !held,
      text: !done ? '' : (Array.isArray(r.segments) && r.segments.length ? r.segments.map(function (g) { return (g.speaker ? g.speaker + ': ' : '') + String(g.text || '').trim(); }).join('\n') : String(r.transcript || '')),
      promises: !done ? [] : (Array.isArray(sum.commitments) ? sum.commitments : []).map(function (p) { return { who: p.who || '', text: String(p.what || ''), due: p.when || '' }; })
    };
  }
  /** users/{uid}/visit_captures: a visit recorded on site and filed on this customer. null: in the Bin, or not kept. */
  function visitItem(v) {
    var p = v.pipelineStatus || '', n = v.notes || {}, wait = p === 'consent_pending' || !v.transcript;     // nothing is read until the consent line is checked
    if (v.binnedAtMs || v.status === 'discarded' || /^(skipped|discarded|purge_pending|quarantined_consent)$/.test(p)) return null;
    return {
      key: 'visit:' + v.id, id: v.id, kind: 'rec', src: v, name: 'Recorded visit', what: 'Recording', date: Number(v.startedAtMs) || 0,
      report: false, shared: false, via: '', can: false, why: 'Recordings stay with your team. They can’t be shared.', needs: p === 'failed' ? REC.failed : '', state: p === 'failed' ? REC.failed : wait ? REC.transcribing : '',
      said: wait ? '' : String(n.summary || ''), text: wait ? '' : String(v.transcript), secs: Number(v.durationSec) || 0, audio: !!v.audioPath && v.audioLive !== false && p !== 'consent_pending',
      promises: wait ? [] : (Array.isArray(n.promises) ? n.promises : []).map(function (x) { return { who: x.who === 'jo' ? 'You' : 'They', text: String(x.text || ''), due: x.due || '' }; })
    };
  }
  /** "2026-12-31" the way people say it; words like "Friday" as they are. */
  function dayText(t) {
    var m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(String(t || ''));
    return m ? new Date(+m[1], m[2] - 1, +m[3]).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: +m[1] === new Date().getFullYear() ? undefined : 'numeric' }) : String(t || '');
  }
  function long(secs) { var t = Math.round(secs || 0); return t < 1 ? '' : t < 60 ? t + ' sec' : Math.floor(t / 60) + ' min' + (t % 60 ? ' ' + t % 60 + ' sec' : ''); }
  var PAPER = { doc: 1, env: 1, report: 1 }, FIXED = ['Internal', 'Shared', 'Reports', 'Notes', 'Documents', 'All Files', 'Templates & Signing'];
  /** The id of a file's line in explorerPlaces, or '' for a kind that goes in no folder (notes, photos, estimates). */
  function placeKey(x) { return PAPER[x.kind] ? x.kind + '_' + x.id : ''; }
  function tidy(name) { return String(name || '').replace(/\s+/g, ' ').trim(); }
  /** Why a folder can't have this name, or ''. folders: [{ id, name }]; self: the one being renamed. */
  function nameProblem(name, folders, self) {
    var n = tidy(name).toLowerCase();
    if (!n) return 'Give the folder a name.';
    if (n.length > 40) return 'Keep the name to 40 letters.';
    if (FIXED.some(function (f) { return f.toLowerCase() === n; })) return 'That name is one of the standard folders. Pick another.';
    return (folders || []).some(function (f) { return f.id !== self && tidy(f.name).toLowerCase() === n; }) ? 'There is already a folder with that name.' : '';
  }
  /** Which files a list holds. A file can be in more than one, and is counted once in each. */
  function inList(x, id) {
    if (x.kind === 'sort') return id === 'action';
    if (id === 'all') return true;
    if (id === 'photos' || id === 'photos-shared') return x.kind === 'photo' && (id === 'photos' || x.shared);
    if (id === 'calls' || id === 'recordings' || id === 'transcripts') return (x.kind === 'call' || x.kind === 'rec') && (id === 'calls' || !!(id === 'recordings' ? x.audio : x.text));
    if (id === 'portal') return x.shared;
    if (id === 'action') return !!x.needs;
    if (id === 'docs-notes') return x.kind === 'note';
    if (!PAPER[x.kind]) return false;
    if (id === 'documents') return true;
    if (id === 'docs-shared') return x.shared;
    if (id.slice(0, 2) === 'f-') return x.place === id.slice(2);
    if (x.place) return false;                    // in one of the customer's own folders, so not in these two
    if (id === 'docs-reports') return x.report;
    return id === 'docs-internal' && !x.shared && !x.report;
  }
  function low(t) { return String(t == null ? '' : t).replace(/[\u2018\u2019]/g, "'").toLowerCase(); }
  /** What can be searched on one row: [where, the words]. What is inside a PDF is not read. */
  function fields(x) {
    var s = x.src || {}, out = [['name', x.kind === 'note' ? '' : x.name], ['kind', x.what]];
    if (x.kind === 'note') out.push(['note', s.text]);
    if (x.kind === 'photo') out.push(['caption', s.description], ['place', s.location], ['damage', s.damageType], ['tags', words(s, 'tags').join(', ')], ['category', s.category]);
    if (x.said != null) out.push(['summary', x.said], ['promises', x.promises.map(function (p) { return p.text; }).join('. ')], ['transcript', x.text]);
    if (x.needs) out.push(['status', x.needs]);
    return out.filter(function (f) { return f[1]; }).map(function (f) { return [f[0], String(f[1])]; });
  }
  /** Every word has to be on the row somewhere. null, or where it was found and a piece of the text around it. */
  function match(x, q) {
    var want = low(q).split(/\s+/).filter(Boolean), f = x.seek || (x.seek = fields(x).map(function (y) { return [y[0], y[1], low(y[1])]; }));
    if (!want.length) return null;
    if (!want.every(function (t) { return f.some(function (y) { return y[2].indexOf(t) !== -1; }); })) return null;
    var phrase = want.join(' '), best = f.filter(function (y) { return y[2].indexOf(phrase) !== -1; })[0]
      || f.filter(function (y) { return want.every(function (t) { return y[2].indexOf(t) !== -1; }); })[0] || f.filter(function (y) { return y[2].indexOf(want[0]) !== -1; })[0];
    var i = best[2].indexOf(phrase), len = phrase.length;
    if (i === -1) { i = best[2].indexOf(want[0]); if (i === -1) i = 0; len = want[0].length; }
    var from = Math.max(0, i - 40), to = Math.min(best[1].length, i + len + 60);
    if (from) { var gap = best[1].slice(from, i).search(/\s/); if (gap !== -1) from += gap + 1; }      // start on a whole word
    return { where: best[0], pre: (from ? '…' : '') + best[1].slice(from, i), hit: best[1].slice(i, i + len), post: best[1].slice(i + len, to) + (to < best[1].length ? '…' : '') };
  }
  function newest(a, b) { return b.date - a.date; }

  if (typeof module !== 'undefined' && module.exports) module.exports = { docItem: docItem, envItem: envItem, reportItem: reportItem, noteItem: noteItem, photoItem: photoItem, estimateItem: estimateItem, estimateOut: estimateOut, inList: inList, placeKey: placeKey, tidy: tidy, nameProblem: nameProblem, callItem: callItem, recItem: recItem, visitItem: visitItem, long: long, photoSorted: photoSorted, sortItem: sortItem, words: words, passes: passes, fields: fields, match: match };
  if (typeof window === 'undefined' || typeof document === 'undefined' || window.NBDExplorerFiles) return;

  var w = window, d = document;
  var ctx = null, box = null, items = [], cur = '', view = {}, picked = '', sheet = null, off = [], extra = {}, timer = 0, early = 0, turn = 0;

  var EMPTY = {
    all: 'Nothing on this customer yet.', portal: 'The customer’s portal shows none of these files yet.', action: 'Nothing is waiting on anyone.',
    documents: 'No documents yet. Create one, or upload a file.', 'docs-internal': 'No internal documents.', 'docs-shared': 'No document is shared with the customer.',
    'docs-reports': 'No reports yet.', 'docs-notes': 'No notes yet.', photos: 'No photos yet. Upload some to start.', 'photos-shared': 'No photo is shared with the customer yet.',
    calls: 'No calls yet. Calls and recordings show up here by themselves.', recordings: 'No recordings yet.', transcripts: 'Nothing has been written down yet.'
  };
  var ICON = { doc: 'docs', env: 'edit', report: 'clipboard', note: 'note', photo: 'camera', estimate: 'estimates', sort: 'camera', call: 'phone', rec: 'target' };

  function make(tag, cls, text) { var e = d.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function ico(n) { return typeof w.nbdIcon === 'function' ? w.nbdIcon(n, 18) : ''; }
  function btn(cls, text, attrs) { var b = make('button', cls, text); b.type = 'button'; Object.keys(attrs || {}).forEach(function (k) { b.setAttribute(k, attrs[k]); }); return b; }
  function day(t) { return t ? new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' }) : 'No date'; }
  function viewer() { return !!(w.NBDRole && w.NBDRole.isViewer && w.NBDRole.isViewer()); }
  function narrow() { return w.innerWidth <= 1180; }
  function web(u) { return /^(https?:\/\/|blob:|data:image\/|\/)/i.test(u || ''); }
  function numbers() { return w.NBDPhotoNumbers && w.NBDPhotoNumbers.label ? w.NBDPhotoNumbers : null; }
  /** ["Internal #57", "Shared #7"] from photo-numbers.js, or nothing. The file name it adds is left off. */
  function photoNumbers(p) { var N = numbers(); return N ? N.label(p).split(' · ').slice(0, 2).filter(function (t) { return t !== 'Not shared'; }) : []; }
  function find(key) { return items.filter(function (x) { return x.key === key; })[0] || null; }

  // ── the files ─────────────────────────────────────────────────────────
  function collect() {
    var now = Date.now(), R = w.NBDCustomerEstimateRows || {}, out = [];
    (w._customerDocs || []).forEach(function (x) { out.push(docItem(x, now)); });
    (extra.envs || []).forEach(function (x) { if (x.status !== 'voided') out.push(envItem(x)); });
    (extra.reports || []).forEach(function (x) { out.push(reportItem(x)); });
    (extra.notes || []).forEach(function (x) { out.push(noteItem(x)); });
    var L = numbers() && w.NBDPhotoNumbersLogic, left = (w._customerPhotos || []).filter(function (p) { return !photoSorted(p); });
    (w._allPhotos || []).forEach(function (p) {
      var x = photoItem(p);
      if (L) x.via = (x.shared = L.isShared(p)) ? 'switch' : '';     // with numbers on, the shared set is what the portal shows
      out.push(x);
    });
    if (left.length) out.push(sortItem(left.length, Math.max.apply(null, left.map(function (p) { return ms(p.uploadedAt || p.date); }))));
    (w._customerEstimates || []).forEach(function (x) { if (!(R.isJunkEstimate && R.isJunkEstimate(x))) out.push(estimateItem(x, R.estimateName ? R.estimateName(x) : '')); });
    var K = w._nbdCalls;
    if (K && K.leadId === w._customerId) (K.calls || []).forEach(function (c) { out.push(callItem(c)); });
    if (!viewer()) (extra.recs || []).forEach(function (r) { if (r.status !== 'soft_deleted') out.push(recItem(r)); });
    if (!viewer()) (extra.visits || []).forEach(function (v) { var x = visitItem(v); if (x) out.push(x); });
    var where = {}, live = {};
    (extra.folders || []).forEach(function (f) { live[f.id] = 1; });
    (extra.places || []).forEach(function (p) { if (live[p.folder]) where[p.id] = p.folder; });
    out.forEach(function (x) { x.place = where[placeKey(x)] || ''; });
    items = out.sort(newest);
  }
  /** The customer's own folders, then three lists the page draws and does not keep. The same questions it asks, so the same rows the rules allow. */
  function readExtra(which) {
    var id = w._customerId, u = w.auth && w.auth.currentUser && w.auth.currentUser.uid, mine = turn;
    if (!id || !u || !w.getDocs || !w.query) { clearTimeout(early); early = setTimeout(readExtra, 300); return; }      // opened before the sign-in was done: ask again, for all of it
    var asks = { notes: ['notes', ['leadId', id]], envs: ['esign_envelopes', ['ownerUid', u], ['leadId', id]], reports: ['reports', ['leadId', id], ['userId', u]], folders: ['leads/' + id + '/explorerFolders'], places: ['leads/' + id + '/explorerPlaces'] };
    if (!viewer()) { asks.recs = ['leads/' + id + '/recordings', ['userId', u]]; asks.visits = ['users/' + u + '/visit_captures', ['attachedLeadId', id]]; }
    (which ? [which] : Object.keys(asks)).forEach(function (k) {
      var a = asks[k];
      w.getDocs(w.query.apply(null, [w.collection.apply(null, [w.db].concat(a[0].split('/')))].concat(a.slice(1).map(function (c) { return w.where(c[0], '==', c[1]); })))).then(function (s) {
        if (mine !== turn || w._customerId !== id) return;
        extra[k] = s.docs.map(function (x) { return Object.assign({}, x.data(), { id: x.id }); });
        refreshSoon();
      }).catch(function (e) { console.warn('[explorer-files] ' + k + ' not read:', e && e.message); });
    });
  }
  function counts() {
    var c = {};
    Object.keys(EMPTY).concat(folders().map(function (f) { return f.id; })).forEach(function (id) { c[id] = items.filter(function (x) { return inList(x, id); }).length; });
    return c;
  }
  function refresh() { if (!ctx) return; collect(); ctx.changed(); if (cur) draw(true); }
  function refreshSoon() { if (!timer) timer = setTimeout(function () { timer = 0; refresh(); }, 60); }

  // ── the customer's own folders ────────────────────────────────────────
  /** null until they are read: no control is offered that could not work. */
  function folders() {
    return (extra.folders || []).map(function (f) { return { id: 'f-' + f.id, label: tidy(f.name) || 'Folder' }; }).sort(function (a, b) { return a.label.localeCompare(b.label); });
  }
  function canFile() { return !!extra.folders && !viewer(); }
  function toast(m, k) { if (typeof w.showToast === 'function') w.showToast(m, k); }
  function at() { return ['leads', w._customerId]; }
  function me() { return w.auth && w.auth.currentUser && w.auth.currentUser.uid; }
  /** Ask for a name until it is a good one, or the person stops. */
  function askName(question, was, self) {
    return Promise.resolve(w.nbdPrompt(question, was)).then(function (v) {
      if (v == null) return null;
      var bad = nameProblem(v, extra.folders, self);
      return bad ? askName(bad, tidy(v), self) : tidy(v);
    });
  }
  /** Resolves to the new folder's id, or null when nothing was made. */
  function newFolder() {
    if (!canFile()) return Promise.resolve(null);
    var lead = w._customerId;
    return askName('Name the new folder. For example Permits or HOA.', '').then(function (name) {
      if (!name || w._customerId !== lead) return null;
      return w.addDoc(w.collection.apply(null, [w.db].concat(at(), 'explorerFolders')), { name: name, createdBy: me(), createdAt: w.serverTimestamp(), updatedAt: w.serverTimestamp() }).then(function (r) {
        extra.folders = (extra.folders || []).concat([{ id: r.id, name: name }]);
        refresh();
        toast('Folder “' + name + '” added', 'success');
        return r.id;
      });
    }).catch(function (e) { console.warn('[explorer-files] folder not made:', e && e.message); toast('The folder wasn’t added. Check your connection and try again.', 'error'); return null; });
  }
  function rename(id) {
    var f = (extra.folders || []).filter(function (x) { return 'f-' + x.id === id; })[0];
    if (!f || !canFile()) return Promise.resolve();
    return askName('Rename this folder.', f.name, f.id).then(function (name) {
      if (!name || name === f.name) return;
      return w.updateDoc(w.doc.apply(null, [w.db].concat(at(), 'explorerFolders', f.id)), { name: name, updatedAt: w.serverTimestamp() }).then(function () { f.name = name; refresh(); toast('Folder renamed', 'success'); });
    }).catch(function (e) { console.warn('[explorer-files] folder not renamed:', e && e.message); toast('The folder wasn’t renamed. Check your connection and try again.', 'error'); });
  }
  /** Put one file in a folder; '' puts it back where it goes by itself. Never touches the file. */
  function moveTo(x, folder) {
    var key = placeKey(x), ref = w.doc.apply(null, [w.db].concat(at(), 'explorerPlaces', key));
    var job = folder ? w.setDoc(ref, { folder: folder, by: me(), at: w.serverTimestamp() }) : w.deleteDoc(ref);
    return Promise.resolve(job).then(function () {
      extra.places = (extra.places || []).filter(function (p) { return p.id !== key; }).concat(folder ? [{ id: key, folder: folder }] : []);
      refresh();
      var f = folders().filter(function (y) { return y.id === 'f-' + folder; })[0];
      toast('Moved to ' + (f ? f.label : x.report ? 'Reports' : 'Internal') + (x.shared ? '. The customer can still see it.' : '. Who can see it didn’t change.'), 'success');
    }).catch(function (e) { console.warn('[explorer-files] file not moved:', e && e.message); refresh(); toast('The file wasn’t moved. Check your connection and try again.', 'error'); });
  }
  function mover(x) {
    if (!canFile() || !placeKey(x)) return null;
    var l = make('label', 'cfe-move', 'Move to folder'), s = make('select', 'cfe-move-to');
    s.setAttribute('data-move', '');
    [['', x.report ? 'Reports' : 'Internal']].concat(folders().map(function (f) { return [f.id.slice(2), f.label]; }), [['+', 'New folder…']]).forEach(function (o) {
      var op = make('option', '', o[1]);
      op.value = o[0];
      s.appendChild(op);
    });
    s.value = x.place;
    l.appendChild(s);
    return l;
  }
  function onMove(e) {
    var s = e.target, x = find(picked);
    if (s.matches && s.matches('.cfe-cut')) { state(cur).cut[s.getAttribute('data-cut')] = s.value; state(cur).many = PAGE; draw(true); return; }
    if (!s.matches || !s.matches('.cfe-move-to') || !x) return;
    if (s.value !== '+') { if (s.value !== x.place) moveTo(x, s.value); return; }
    s.value = x.place;
    newFolder().then(function (id) { var y = find(x.key); if (id && y) moveTo(y, id); });
  }

  // ── the list ──────────────────────────────────────────────────────────
  function state(id) { return view[id] || (view[id] = { q: '', only: 'all', many: PAGE, grid: /^photos/.test(id), cut: {} }); }
  function badge(x) { return make('span', 'cfe-badge' + (x.shared ? ' is-shared' : ''), x.shared ? 'SHARED' : 'INTERNAL'); }
  function thumb(x) {
    var u = x.kind === 'photo' && ((x.src.urls && (x.src.urls.thumb || x.src.urls.med)) || x.src.url), s = make('span', 'cfe-thumb');
    if (u && web(u)) {
      var i = make('img');
      i.loading = 'lazy'; i.decoding = 'async'; i.alt = ''; i.src = u;
      s.appendChild(i);
    } else s.innerHTML = ico(ICON[x.kind] || 'docs');
    return s;
  }
  var WHERE = { kind: 'file type', place: 'location', damage: 'damage type' };
  function found(m) {
    var el = make('span', 'cfe-file-hit', 'In the ' + (WHERE[m.where] || m.where) + ': ');
    [['', m.pre], ['mark', m.hit], ['', m.post]].forEach(function (p) { el.appendChild(p[0] ? make(p[0], '', p[1]) : d.createTextNode(p[1].replace(/\s+/g, ' '))); });
    return el;
  }
  function row(x, grid, m) {
    var li = make('li'), b = btn('cfe-file', '', { 'data-file': x.key }), mid = make('span', 'cfe-file-mid'), num = x.kind === 'photo' ? photoNumbers(x.src) : [];
    b.classList.toggle('is-on', x.key === picked);
    if (x.key === picked) b.setAttribute('aria-current', 'true');
    mid.appendChild(make('span', 'cfe-file-name', x.name));
    mid.appendChild(make('span', 'cfe-file-sub', num.concat(grid ? [] : [x.what, day(x.date)], x.secs ? [long(x.secs)] : [], x.signed ? ['Signed'] : []).join(' · ')));
    if (m) mid.appendChild(found(m));
    if (x.needs) mid.appendChild(make('span', 'cfe-file-needs', x.needs));
    b.appendChild(thumb(x));
    b.appendChild(mid);
    if (x.kind !== 'sort') b.appendChild(badge(x));
    li.appendChild(b);
    return li;
  }
  function draw(keep) {
    var st = state(cur), hold = keep && d.activeElement && d.activeElement.getAttribute && box.contains(d.activeElement) ? d.activeElement.getAttribute('data-file') : null;
    var all = items.filter(function (x) { return inList(x, cur); });
    var pics = /^photos/.test(cur), hits = all.filter(function (x) { return (!pics || passes(x.src, st.cut)) && (st.only === 'all' || (st.only === 'shared') === x.shared); });
    var hit = {}, ask = st.q.trim();
    if (ask) hits = hits.filter(function (x) { return (hit[x.key] = match(x, ask)); });
    var mixed = all.some(function (x) { return x.shared; }) && all.some(function (x) { return !x.shared; });
    var bar = box.querySelector('.cfe-only'), ul = box.querySelector('.cfe-list'), more = box.querySelector('.cfe-more'), none = box.querySelector('.cfe-empty');
    bar.hidden = !mixed && st.only === 'all';
    Array.prototype.forEach.call(bar.children, function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-only') === st.only)); });
    cuts(all, st, pics);
    ul.classList.toggle('is-grid', pics && st.grid);
    ul.textContent = '';
    hits.slice(0, st.many).forEach(function (x) { ul.appendChild(row(x, pics && st.grid, hit[x.key])); });
    more.hidden = hits.length <= st.many;
    more.textContent = 'Show more (' + (hits.length - Math.min(st.many, hits.length)) + ' left)';
    none.hidden = !!hits.length;
    none.textContent = all.length && ask ? 'Nothing in ' + ctx.name() + ' matches “' + ask + '”.' : all.length && pics && CUTS.some(function (c) { return st.cut[c[0]]; }) ? 'No photo matches. Change what you picked above.' : all.length ? 'None of these are ' + (st.only === 'shared' ? 'shared.' : 'internal.') : viewer() && inList({ kind: 'call', audio: 1, text: 1 }, cur) && cur !== 'all' ? 'Calls and recordings are hidden for your role.' : EMPTY[cur] || 'This folder is empty. Open a file and use “Move to folder” to put it here.';
    var find1 = box.querySelector('.cfe-find'), inp = find1.querySelector('input'), wide = box.querySelector('.cfe-wide');
    find1.hidden = !all.length;
    if (inp !== d.activeElement || !st.q) inp.value = st.q;
    inp.setAttribute('aria-label', 'Search in ' + ctx.name());
    box.querySelector('.cfe-told').textContent = ask ? hits.length + (hits.length === 1 ? ' match' : ' matches') : '';
    wide.hidden = !ask || cur === 'all' || !!hits.length;
    if (hold) { var h = ul.querySelector('[data-file="' + hold + '"]'); if (h) h.focus({ preventScroll: true }); }
    var x = picked && find(picked);
    if (!x && sheet) ctx.back();
    else if (!x || (!sheet && !inList(x, cur))) { picked = ''; paintPreview(null); }
    else if (keep || sheet) paintPreview(x, true);       // a sheet stays on its file when a change took it off the list behind
  }

  /** Photos: grid or list, and one picker for each kind of word at least two photos differ in. */
  function cuts(all, st, pics) {
    var box2 = box.querySelector('.cfe-cuts'), held = box2.contains(d.activeElement) && d.activeElement.getAttribute('data-cut');
    box2.hidden = !pics || !all.length;
    box2.textContent = '';
    if (box2.hidden) return;
    CUTS.forEach(function (c) {
      var seen = {};
      all.forEach(function (x) { words(x.src, c[0]).forEach(function (t) { seen[t] = 1; }); });
      var list = Object.keys(seen).sort();
      if (st.cut[c[0]] && !seen[st.cut[c[0]]]) st.cut[c[0]] = '';
      if (list.length < 2 && !st.cut[c[0]]) return;
      var s = make('select', 'cfe-cut');
      s.setAttribute('data-cut', c[0]);
      s.setAttribute('aria-label', c[1]);
      [''].concat(list).forEach(function (t) { var o = make('option', '', t || c[2]); o.value = t; s.appendChild(o); });
      s.value = st.cut[c[0]] || '';
      box2.appendChild(s);
    });
    var g = make('div', 'cfe-look');
    g.setAttribute('role', 'group');
    g.setAttribute('aria-label', 'Show photos as');
    [['grid', 'Grid'], ['list', 'List']].forEach(function (o) { g.appendChild(btn('ui-chip', o[1], { 'data-look': o[0], 'aria-pressed': String((o[0] === 'grid') === st.grid) })); });
    box2.appendChild(g);
    if (held) { var h = box2.querySelector('[data-cut="' + held + '"]'); if (h) h.focus({ preventScroll: true }); }
  }

  // ── the preview ───────────────────────────────────────────────────────
  function facts(x) {
    var s = x.src, out = [['Kind', x.what], ['Date', day(x.date)]];
    if (x.kind === 'doc' && s.size != null) out.push(['Size', s.size > 1048576 ? (s.size / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(s.size / 1024)) + ' KB']);
    if (x.kind === 'note' && s.createdBy) out.push(['By', s.createdBy]);
    if (x.secs) out.push(['Length', long(x.secs)]);
    if (x.kind === 'call' && x.src.handledAtMs) out.push(['Handled', day(x.src.handledAtMs)]);
    if (x.signed) out.push(['Signed', day(ms(s.bothSignedAt || s.signedAt))]);
    if (x.kind === 'photo') {
      photoNumbers(s).forEach(function (n) { out.push(['Number', n]); });
      [['About', s.category], ['Where', s.location], ['Damage', s.damageType], ['Tags', words(s, 'tags').join(', ')]].forEach(function (f) { if (f[1]) out.push(f); });
    }
    return out;
  }
  /** The page's own buttons for this paper (sign your side, turn off the signing link, send for review, remove). */
  function ownButtons(x) {
    var from = x.kind === 'doc' && d.querySelector('#docList [data-doc-id="' + (w.CSS && w.CSS.escape ? w.CSS.escape(x.id) : x.id) + '"] .doc-actions');
    if (!from) return [];
    return Array.prototype.filter.call(from.children, function (b) {
      return !b.matches('a, [data-doc-view], [data-doc-pdf], [data-doc-homeowner-share], [data-doc-share]');
    }).map(function (b) {
      var c = b.cloneNode(true);
      c.removeAttribute('style');
      c.className = 'btn btn-ghost cfe-act';
      if (c.getAttribute('data-action') === 'deleteCustomerDoc') c.textContent = 'Remove from this customer';
      return c;
    });
  }
  function opener(x) {
    var s = x.src, a;
    if (x.kind === 'doc') {
      if (s.url) { a = make('a', 'btn btn-orange cfe-act', 'Open'); a.href = s.url; a.target = '_blank'; a.rel = 'noopener noreferrer'; return a; }
      if (s.htmlPath) return btn('btn btn-orange cfe-act', 'Open', { 'data-doc-view': x.id });
      if (s.pdfPath) return btn('btn btn-orange cfe-act', 'Open', { 'data-doc-pdf': x.id });
      return null;
    }
    if (x.kind === 'env') {
      if (x.signed) return btn('btn btn-orange cfe-act', 'Open signed copy', { 'data-cfe-do': 'env' });
      a = make('a', 'btn btn-orange cfe-act', 'Open'); a.href = '/pro/esign-setup?lead=' + encodeURIComponent(w._customerId) + '&env=' + encodeURIComponent(x.id); return a;
    }
    if (x.kind === 'photo') return btn('btn btn-orange cfe-act', 'Full screen', { 'data-cfe-do': 'photo' });
    if (x.audio) return btn('btn btn-orange cfe-act', 'Play recording', { 'data-cfe-do': 'play' });
    if (x.kind === 'sort') { a = make('a', 'btn btn-orange cfe-act', 'Review & Sort'); a.href = '/pro/photo-review?id=' + encodeURIComponent(w._customerId); return a; }
    if (x.kind === 'estimate') return btn('btn btn-orange cfe-act', 'Go to Estimates', { 'data-cfe-do': 'estimates' });
    if (x.kind === 'report' && web(s.htmlUrl)) { a = make('a', 'btn btn-orange cfe-act', 'Open'); a.href = s.htmlUrl; a.target = '_blank'; a.rel = 'noopener noreferrer'; return a; }
    return null;
  }
  function sharing(x) {
    var p = make('div', 'cfe-share'), line = make('p', 'cfe-share-line'), role = viewer();
    line.textContent = x.via === 'link' ? 'The link to this report is on until ' + day(ms(x.src.shareEnds)) + ', so the portal lists it.'
      : x.via === 'switch' ? 'The customer can see this in their portal.' : x.why || 'Only your team can see this.';
    p.appendChild(line);
    if (x.can && !role && x.via !== 'link') {
      p.appendChild(x.kind === 'doc'
        ? btn('btn btn-ghost cfe-act', x.shared ? 'Stop sharing' : 'Share with customer', { 'data-doc-homeowner-share': x.id })
        : btn('btn btn-ghost cfe-act', x.shared ? 'Stop sharing' : 'Share with customer', { 'data-action': 'toggleHomeownerShare', 'data-arg': x.id }));
    }
    return p;
  }
  function frame(src, html, name) {
    var f = make('iframe', 'cfe-frame');
    f.title = 'Preview of ' + name;
    // A stored page is shown with its scripts off. A PDF needs the browser's own viewer, which a sandbox blocks.
    if (html != null) { f.setAttribute('sandbox', ''); f.srcdoc = html; } else f.src = src;
    return f;
  }
  function say(text) { return make('p', 'cfe-nopre', text); }
  /** A call or a recording, in order: what it was about, who promised what, and every word of it. */
  function heard(x) {
    var el = make('div', 'cfe-heard'), part = function (title, body) { el.appendChild(make('h4', 'cfe-heard-h', title)); el.appendChild(body); };
    if (x.said) part('Summary', make('p', '', x.said));
    if (x.promises.length) {
      var ul = make('ul');
      x.promises.forEach(function (p) {
        var li = make('li');
        if (p.who) { li.appendChild(make('b', '', p.who)); li.appendChild(d.createTextNode(': ')); }
        li.appendChild(d.createTextNode(p.text + (p.due ? ' (by ' + dayText(p.due) + ')' : '')));
        ul.appendChild(li);
      });
      part('Promises', ul);
    }
    if (x.text) part('Transcript', make('div', 'cfe-words', x.text));
    if (!el.firstChild) el.appendChild(say(x.state ? x.state + '.' : 'Nothing has been written down for this one yet.'));
    return el;
  }
  var tapes = {};     // key → blob: URL, let go in unmount()
  function tape(x, step) {
    if (x.kind === 'call') return Promise.resolve(w._nbdCalls.audio(x.id, step));
    if (tapes[x.key]) return Promise.resolve(tapes[x.key]);
    return import('/assets/vendor/firebase/10.12.2/firebase-storage.js').then(function (S) { return S.getBlob(S.ref(w.storage, x.src.audioPath)); }).then(function (b) { return (tapes[x.key] = URL.createObjectURL(b)); });
  }
  /** Asked for by hand, played from a copy in this tab: there is never a link to a recording. */
  function play(x, b) {
    var slot = box.querySelector('.cfe-tape');
    if (!slot || slot.getAttribute('data-busy')) return;
    var tell = function (t) { slot.textContent = t; };
    slot.setAttribute('data-busy', '1');
    b.setAttribute('aria-disabled', 'true');
    tell('Loading the recording…');
    tape(x, tell).then(function (url) {
      if (!slot.isConnected || picked !== x.key) return;
      var a = make('audio');
      a.controls = true; a.src = url;
      a.setAttribute('aria-label', 'Recording: ' + x.name);
      tell('');
      slot.appendChild(a);
      b.remove();
      a.focus({ preventScroll: true });
      Promise.resolve(a.play()).catch(function () { /* they can press play */ });
    }).catch(function (e) {
      console.warn('[explorer-files] recording not loaded:', e && e.message);
      slot.removeAttribute('data-busy');
      b.removeAttribute('aria-disabled');
      if (slot.isConnected) tell('The recording didn’t load. Check your connection and try again.');
    });
  }
  /** What the file looks like, or a plain line that it can't be shown here. Fills `into` when it is ready. */
  function look(x, into) {
    var s = x.src, put = function (el) { into.textContent = ''; into.appendChild(el); }, isPdf = /\.pdf$/i.test(s.name || '') || !!s.pdfPath;
    if (x.said != null) { put(heard(x)); return; }
    if (x.kind === 'note') { put(make('div', 'cfe-note', s.text || '')); return; }
    if (x.kind === 'sort') { put(say('These photos have no before, during or after yet, or nobody has said where they were taken.')); return; }
    if (x.kind === 'estimate') { put(say('Open Estimates to see the lines, change it or send it.')); return; }
    if (x.kind === 'env') { put(say(x.signed ? 'Open the signed copy to read it.' : x.needs + '.')); return; }
    if (x.kind === 'photo' || (s.url && /\.(jpe?g|png|webp|gif|svg)$/i.test(s.name || ''))) {
      var u = x.kind === 'photo' ? (s.urls && (s.urls.med || s.urls.full)) || s.url : s.url;
      if (!web(u)) { put(say('This picture can’t be shown here.')); return; }
      var i = make('img', 'cfe-pic'); i.alt = x.name; i.decoding = 'async'; i.src = u;
      i.addEventListener('error', function () { put(say('This picture didn’t load.')); });
      put(i);
      return;
    }
    var html = function (h) { var L = w.NBDDocPhoneLayout; put(frame('', L ? L.withPhoneLayout(h) : h, x.name)); };
    if (x.kind === 'report') { if (typeof s.html === 'string' && s.html) html(s.html); else put(say('No preview for this report.')); return; }
    if (isPdf && w.innerWidth <= 820) { put(say('Tap Open to read this PDF.')); return; }   // a phone's browser won't draw one inside a page
    if (isPdf && s.url) { put(frame(s.url, null, x.name)); return; }
    if (!s.htmlPath && !s.pdfPath) { put(say(s.url ? 'No preview for this kind of file. Open it instead.' : 'There is no file here to show yet.')); return; }
    put(say('Loading the preview…'));
    var here = into;
    w.NBDCustomerDocs.call(s.htmlPath ? 'getDocumentHtml' : 'getDocumentPdfUrl', { leadId: w._customerId, docId: x.id }).then(function (r) {
      if (!here.isConnected || picked !== x.key) return;
      if (r.html) html(r.html); else if (web(r.url)) put(frame(r.url, null, x.name)); else put(say('No preview for this document.'));
    }).catch(function () { if (here.isConnected) put(say('The preview didn’t load. Open the document instead.')); });
  }
  function paintPreview(x, light) {
    var p = box.querySelector('.cfe-pre'), was = p.getAttribute('data-shown');
    if (!x) {
      p.removeAttribute('data-shown');
      p.textContent = '';
      p.appendChild(make('p', 'cfe-pre-none', 'Pick a file to see it here.'));
      return;
    }
    if (!(light && was === x.key)) {
      p.setAttribute('data-shown', x.key);
      p.textContent = '';
      ['cfe-pre-top', 'cfe-tape', 'cfe-pre-look', 'cfe-pre-foot'].forEach(function (c) { p.appendChild(make('div', c)); });
      look(x, p.querySelector('.cfe-pre-look'));
    }
    var top = p.querySelector('.cfe-pre-top'), foot = p.querySelector('.cfe-pre-foot'), h = make('h3', 'cfe-pre-name', x.name), dl = make('dl', 'cfe-facts'), acts = make('div', 'cfe-pre-acts');
    var held = p.contains(d.activeElement) ? ['data-cfe-shut', 'data-doc-homeowner-share', 'data-action', 'data-move'].filter(function (a) { return d.activeElement.hasAttribute(a); })[0] : '';
    top.textContent = ''; foot.textContent = '';
    h.id = 'cfePreName';
    top.appendChild(btn('cfe-x cfe-pre-x', '', { 'data-cfe-shut': '', 'aria-label': 'Close the preview' }));
    top.firstChild.innerHTML = ico('close');
    top.appendChild(h);
    if (x.kind !== 'sort') top.appendChild(badge(x));
    if (x.needs) foot.appendChild(make('p', 'cfe-file-needs', x.needs));
    facts(x).forEach(function (f) { dl.appendChild(make('dt', '', f[0])); dl.appendChild(make('dd', '', f[1])); });
    if (x.kind !== 'sort') foot.appendChild(dl);
    var mv = mover(x);
    if (mv) foot.appendChild(mv);
    if (x.kind !== 'sort') foot.appendChild(sharing(x));
    var o = opener(x);
    if (o && !(x.audio && p.querySelector('.cfe-tape audio'))) acts.appendChild(o);
    if (x.kind === 'call' && !viewer()) acts.appendChild(btn('btn btn-ghost cfe-act', 'Call actions', { 'data-cfe-do': 'call' }));
    if (x.kind === 'photo' && !viewer()) acts.appendChild(btn('btn btn-ghost cfe-act', 'Edit or sort', { 'data-cfe-do': 'edit' }));
    if (!viewer()) ownButtons(x).forEach(function (b) { acts.appendChild(b); });
    if (acts.childNodes.length) foot.insertBefore(acts, foot.firstChild);
    if (held) { var f = p.querySelector('[' + held + ']'); if (f) f.focus({ preventScroll: true }); }
  }
  function pick(key) {
    var x = find(key);
    if (!x) return;
    picked = key;
    Array.prototype.forEach.call(box.querySelectorAll('.cfe-file'), function (b) {
      var on = b.getAttribute('data-file') === key;
      b.classList.toggle('is-on', on);
      if (on) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current');
    });
    paintPreview(x);
    if (narrow() && !sheet) { ctx.push(key); openSheet(); }
  }

  // ── on a phone the preview is a sheet over the list ───────────────────
  function openSheet() {
    var p = box.querySelector('.cfe-pre');
    sheet = { from: picked };
    d.documentElement.classList.add('cfe-sheet');
    p.setAttribute('role', 'dialog');
    p.setAttribute('aria-modal', 'true');
    p.setAttribute('aria-labelledby', 'cfePreName');
    var x = p.querySelector('[data-cfe-shut]');
    if (x) x.focus({ preventScroll: true });
  }
  function shutSheet() {
    if (!sheet) return;
    var key = sheet.from, p = box.querySelector('.cfe-pre');
    sheet = null;
    d.documentElement.classList.remove('cfe-sheet');
    ['role', 'aria-modal', 'aria-labelledby'].forEach(function (a) { p.removeAttribute(a); });
    var b = box.querySelector('.cfe-list [data-file="' + key + '"]');
    if (b) b.focus({ preventScroll: true });
  }
  /** Back and Forward. True when the step was only about the sheet. */
  function pop(s) {
    if (sheet && !s.cfeFile) { shutSheet(); return true; }
    if (!sheet && s.cfeFile && narrow() && find(s.cfeFile) && cur) { picked = s.cfeFile; paintPreview(find(picked)); openSheet(); }
    return false;
  }

  // ── hands ─────────────────────────────────────────────────────────────
  var allowed = null, SHARES = '[data-doc-homeowner-share], [data-doc-share], [data-action="toggleHomeownerShare"]';
  /**
   * One question in front of every "show this to the homeowner" switch on the page while File Explorer is on, whichever
   * list the button is in, and in front of a photo report's "Share link", which puts it on the portal too. A no changes
   * nothing. A yes presses the page's own button for that one file.
   */
  function askFirst(e) {
    var b = e.target && e.target.closest && e.target.closest(SHARES);
    if (!b || b === allowed) return;
    var isLink = b.hasAttribute('data-doc-share');
    var isDoc = isLink || b.hasAttribute('data-doc-homeowner-share'), id = b.getAttribute(isLink ? 'data-doc-share' : isDoc ? 'data-doc-homeowner-share' : 'data-arg');
    var x = find((isDoc ? 'doc:' : 'photo:') + id);
    if (isLink && x && linkOn(x.src, Date.now())) return;       // the link is out already: this only copies it
    e.preventDefault();
    e.stopImmediatePropagation();
    if (w.NBDRole && w.NBDRole.guard && !w.NBDRole.guard()) return;
    if (!x) { if (w.showToast) w.showToast('Still reading this customer’s files. Try again in a moment.', 'info'); return; }
    if (!isLink && !x.can) return;
    if (!isDoc && x.via === 'switch' && numbers()) { Promise.resolve(w.toggleHomeownerShare(id)).then(refresh); return; }   // photo-numbers.js asks its own, better question
    var on = !isLink && x.via === 'switch', what = isDoc ? '“' + x.name + '”' : 'this photo' + (x.src.description ? ' (“' + x.src.description + '”)' : '');
    var ask = on ? 'Stop sharing ' + what + '?\n\nIt comes off the customer’s portal. A copy they already saved stays with them.'
      : isLink ? 'Make a link to ' + what + '?\n\nAnyone with the link can open this one report for 30 days without signing in, and it will show in the customer’s portal. No email or text goes out.'
      : 'Share ' + what + ' with the customer?\n\nThis one ' + (isDoc ? 'file' : 'photo') + ' will show in their portal. Nothing else changes, and no email or text goes out.';
    Promise.resolve(window.nbdConfirm ? window.nbdConfirm(ask, { confirmText: on ? 'Stop sharing' : isLink ? 'Make the link' : 'Share' }) : w.confirm(ask)).then(function (yes) {
      if (yes !== true) { if (b.isConnected) b.focus({ preventScroll: true }); return; }
      if (!isDoc) { Promise.resolve(w.toggleHomeownerShare(id)).then(refresh); return; }
      var go = b;
      if (!b.isConnected) { go = b.cloneNode(true); go.hidden = true; d.body.appendChild(go); }
      allowed = go;
      try { go.click(); } finally { allowed = null; if (go !== b) go.remove(); }
    });
  }
  function onClick(e) {
    var t = e.target.closest && e.target.closest('[data-file], [data-only], .cfe-wide, [data-look], .cfe-more, [data-cfe-shut], [data-cfe-do]');
    if (!t || !box.contains(t)) return;
    if (t.hasAttribute('data-file')) { pick(t.getAttribute('data-file')); return; }
    if (t.classList.contains('cfe-wide')) { var q = state(cur).q; state('all').q = q; state('all').only = 'all'; ctx.open('all'); draw(); box.querySelector('.cfe-find input').focus({ preventScroll: true }); return; }
    if (t.hasAttribute('data-only')) { state(cur).only = t.getAttribute('data-only'); state(cur).many = PAGE; draw(); return; }
    if (t.hasAttribute('data-look')) {
      state(cur).grid = t.getAttribute('data-look') === 'grid';
      draw();
      var again = box.querySelector('[data-look="' + t.getAttribute('data-look') + '"]');
      if (again) again.focus({ preventScroll: true });
      return;
    }
    if (t.classList.contains('cfe-more')) {
      var had = state(cur).many;
      state(cur).many += PAGE;
      draw();
      var next = box.querySelectorAll('.cfe-file')[had];
      if (next) next.focus({ preventScroll: true });
      return;
    }
    if (t.hasAttribute('data-cfe-shut')) { if (sheet) ctx.back(); return; }
    var x = find(picked), how = t.getAttribute('data-cfe-do');
    if (!x) return;
    if (how === 'estimates') ctx.open('estimates');
    else if (how === 'play') play(x, t);
    else if (how === 'call') {
      ctx.open('calls-tools');
      var card = d.querySelector('#callsList [data-call-card="' + (w.CSS && w.CSS.escape ? w.CSS.escape(x.id) : x.id) + '"]');
      if (card) card.scrollIntoView({ block: 'center' });
    }
    else if (how === 'env') { Array.prototype.some.call(d.querySelectorAll('#esignEnvelopeList [data-esign-open]'), function (b) { if (b.getAttribute('data-esign-open') !== x.src.signedPath) return false; b.click(); return true; }); }
    else if (how === 'edit') {
      ctx.open('photos-tools');
      var tile = d.querySelector('#photosByPhase [data-photo-id="' + x.id + '"]');
      if (tile) tile.scrollIntoView({ block: 'center' });
    } else if (how === 'photo' && w.openPhotoLightbox) { var a = w._allPhotos || []; w.openPhotoLightbox(x.src.url, x.src.description, a, a.indexOf(x.src)); }
  }
  var typing = 0;
  function onType(e) {
    if (!e.target.closest('.cfe-find')) return;
    var st = state(cur), id = cur;
    st.q = e.target.value;
    clearTimeout(typing);
    typing = setTimeout(function () { if (ctx && cur === id) { st.many = PAGE; draw(true); } }, 120);
  }
  function onKey(e) {
    var p = box.querySelector('.cfe-pre');
    if (sheet && p.contains(e.target)) {
      if (e.key === 'Escape') { e.preventDefault(); ctx.back(); return; }
      if (e.key !== 'Tab') return;
      var f = Array.prototype.filter.call(p.querySelectorAll('a[href], button, select, iframe, audio'), function (n) { return n.offsetHeight; }), i = f.indexOf(e.target);
      if (e.shiftKey && i === 0) { e.preventDefault(); f[f.length - 1].focus(); } else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); }
      return;
    }
    if (!e.target.matches || !e.target.matches('.cfe-file')) return;
    var rows = Array.prototype.slice.call(box.querySelectorAll('.cfe-file')), at = rows.indexOf(e.target);
    var g = box.querySelector('.cfe-list.is-grid'), step = 1;
    if (g) { var y = rows[0].offsetTop; step = rows.filter(function (b) { return b.offsetTop === y; }).length || 1; }
    var to = e.key === 'ArrowDown' ? at + step : e.key === 'ArrowUp' ? at - step : g && e.key === 'ArrowRight' ? at + 1 : g && e.key === 'ArrowLeft' ? at - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? rows.length - 1 : null;
    if (to === null || !rows[to]) return;
    e.preventDefault();
    rows[to].focus();
    if (!narrow()) pick(rows[to].getAttribute('data-file'));
  }

  // ── in and out ────────────────────────────────────────────────────────
  function mount(el, c) {
    box = el; ctx = c; turn++;
    view = {}; picked = ''; cur = ''; extra = {};
    box.textContent = '';
    var left = make('div', 'cfe-left'), only = make('div', 'cfe-only'), pre = make('aside', 'cfe-pre');
    only.setAttribute('role', 'group');
    only.setAttribute('aria-label', 'Show');
    [['all', 'All'], ['internal', 'Internal'], ['shared', 'Shared']].forEach(function (o) { only.appendChild(btn('ui-chip', o[1], { 'data-only': o[0], 'aria-pressed': 'false' })); });
    pre.setAttribute('aria-label', 'Preview');
    var find1 = make('div', 'cfe-find'), inp = make('input', 'ui-input cfe-ask'), told = make('span', 'cfe-told');
    inp.type = 'search'; inp.placeholder = 'Search names, captions, notes and transcripts'; inp.autocomplete = 'off'; inp.enterKeyHint = 'search';
    told.setAttribute('role', 'status');
    find1.appendChild(inp);
    find1.appendChild(told);
    left.appendChild(find1);
    left.appendChild(make('div', 'cfe-cuts'));
    left.appendChild(only);
    left.appendChild(make('ul', 'cfe-list'));
    left.appendChild(btn('btn btn-ghost cfe-more', 'Show more'));
    left.appendChild(make('p', 'cfe-empty'));
    left.appendChild(btn('btn btn-ghost cfe-wide', 'Search all files'));
    box.appendChild(left);
    box.appendChild(pre);
    paintPreview(null);
    var on = function (t, ev, fn, cap) { t.addEventListener(ev, fn, cap); off.push(function () { t.removeEventListener(ev, fn, cap); }); };
    on(d, 'click', askFirst, true);
    on(box, 'click', onClick);
    on(box, 'keydown', onKey);
    on(box, 'input', onType);
    on(box, 'change', onMove);
    // The page redraws its own lists when something changed: that is the sign to look again.
    [['docList'], ['photosByPhase'], ['estimateList'], ['callsList'], ['voiceIntelRoot', 'recs', '[data-slot="list"]'], ['notesList', 'notes'], ['esignEnvelopeList', 'envs'], ['reportList', 'reports']].forEach(function (x) {
      var el2 = d.getElementById(x[0]);
      if (!el2 || !w.MutationObserver) return;
      var m = new MutationObserver(function (seen) {
        if (x[2] && !seen.some(function (c) { return c.target.matches(x[2]); })) return;      // not the clock of a recording under way
        if (x[1]) readExtra(x[1]); else refreshSoon();
      });
      m.observe(el2, { childList: true, subtree: !!x[2] });
      off.push(function () { m.disconnect(); });
    });
    collect();
    readExtra();
    ctx.changed();
  }
  function unmount() {
    if (!ctx) return;
    shutSheet();
    turn++;
    off.forEach(function (f) { f(); });
    off = [];
    clearTimeout(timer);
    clearTimeout(typing);
    clearTimeout(early);
    Object.keys(tapes).forEach(function (k) { URL.revokeObjectURL(tapes[k]); });
    tapes = {};
    timer = 0; ctx = null; box = null; cur = ''; items = [];
  }
  function show(id) { if (!ctx || id === cur) return; picked = ''; paintPreview(null); cur = id; if (id) draw(); }

  w.NBDExplorerFiles = { mount: mount, unmount: unmount, show: show, refresh: refresh, counts: counts, pop: pop, openFile: pick, folders: folders, ready: function () { return !!extra.folders; }, canFile: canFile, newFolder: newFolder, rename: rename };
})();

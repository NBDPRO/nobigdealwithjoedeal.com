/**
 * job-packet.js: "Paid-job packet" on the customer page's Finished-job check
 * (2026-12-26, J-056). One PDF for a customer who has paid in full: a cover, the
 * receipt for the whole job, the warranty certificate and the job photos.
 *
 * The server (functions/job-packet.js) reads the invoices, says whether the job
 * is paid in full, and prints. This dialog shows the rep what will be in it:
 * the money as the server read it, the warranty from the estimate that was paid
 * for (warranty-cert.js, the certificate's own words) and the photos, each one
 * a tap to leave out. Nothing is sent to the customer and nothing is filed.
 *
 * Loaded on demand by job-closeout.js. Pure half first, exported for
 * tests/job-packet-ui-2026-12-26.test.js.
 */
(function (root) {
  'use strict';

  function ms(t) {
    if (!t) return 0;
    if (typeof t.toMillis === 'function') return t.toMillis();
    if (typeof t.seconds === 'number') return t.seconds * 1000;
    if (t instanceof Date) return t.getTime();
    var n = typeof t === 'number' ? t : Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(t) ? t + 'T12:00:00' : t);
    return isFinite(n) ? n : 0;
  }
  function two(n) { return (n < 10 ? '0' : '') + n; }
  function day(at) { var d = new Date(at); return at ? d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()) : ''; }

  /** The day the work was finished, from the record. '' when nothing says: never today's date. */
  function installDay(lead, job) {
    var l = lead || {}, at = ms(job && job.installCompletedAt);
    if (!at && !(job && job.id && l.activeJobId && job.id !== l.activeJobId)) {
      at = ms(l.installCompletedAt);
      (Array.isArray(l.stageHistory) ? l.stageHistory : []).forEach(function (h) {
        if (!at && h && (h.to === 'install_complete' || h.stage === 'install_complete')) at = ms(h.timestamp || h.at);
      });
    }
    return day(at);
  }

  /**
   * The certificate already filed on this customer, against the one the estimate
   * gives now. → { mismatch } | { same, installDate, work } | {}
   */
  function filedCert(filed, now) {
    if (!filed || !filed.tier || !filed.certNumber) return {};
    if (filed.tier !== now.tier) return { mismatch: true };
    var same = ['pledgeLine', 'workmanshipLine', 'manufacturerLine'].every(function (k) { return (filed[k] || '') === (now[k] || ''); });
    return { same: same, certNumber: filed.certNumber, installDate: /^\d{4}-\d{2}-\d{2}$/.test(filed.installDate || '') ? filed.installDate : '',
      // The certificate wizard starts "work" from the damage type, which never goes on this paper.
      work: /damage|hail|wind|storm|claim|insur/i.test(filed.work || '') ? '' : String(filed.work || '') };
  }

  /**
   * The page's photos as packet photos, in the rep's own order, best ones picked first. sharedOnly (flag photoNumbers):
   * only the one shared set, which is all the server will print (functions/job-packet.js).
   */
  function pickPhotos(list, opts) {
    var o = opts || {}, url = o.imageUrl || function () { return ''; }, caption = o.caption || function () { return ''; }, dated = o.dateLabel || function () { return ''; };
    var rows = (Array.isArray(list) ? list : []).filter(function (p) {
      return p && p.deleted !== true && !p.deletedAt && !(o.sharedOnly && !(p.sharedWithHomeowner === true && (p.source !== 'homeowner' || p.sharedSet === true))) && !(o.jobId && p.jobId && p.jobId !== o.jobId);
    });
    if (o.compare) rows = rows.slice().sort(o.compare);
    var out = rows.map(function (p) {
      var ph = String(p.phase || p.tag || p.type || p.category || '').toLowerCase(), d = dated(p) || '';
      // The rep's own words only: an AI caption describes damage, and so does a caption that is only the damage type.
      var c = caption(Object.assign({}, p, { aiSuggestion: null, aiCaption: '', inferredLocation: null })) || '';
      if (c === p.location || c.toLowerCase() === String(p.damageType || '').replace(/[_-]/g, ' ').toLowerCase()) c = '';
      return { id: p.id, url: url(p), thumb: (p.urls && (p.urls.thumb || p.urls.med)) || '', phase: ['before', 'during', 'after'].filter(function (k) { return ph.indexOf(k) !== -1; })[0] || 'other',
        caption: c, location: p.location || '', date: /^Uploaded/.test(d) ? '' : d, shared: p.sharedWithHomeowner === true };
    }).filter(function (p) { return p.url; });
    var curated = out.some(function (p) { return p.shared; }), left = o.max || 24;
    // Shared photos when the rep has shared any; else the finished work first, then before, during and the rest.
    ['after', 'before', 'during', 'other'].forEach(function (phase) {
      out.forEach(function (p) {
        if (p.phase === phase) { p.on = left > 0 && (!curated || p.shared); if (p.on) left--; }
      });
    });
    return out;
  }

  var api = { installDay: installDay, filedCert: filedCert, pickPhotos: pickPhotos };
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; return; }

  var doc = root.document;
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function toast(m, t) { if (typeof root.showToast === 'function') root.showToast(m, t || 'info'); }

  async function call(packet, filename) {
    if (!root._functions || !root._httpsCallable) {
      var mod = await import('/assets/vendor/firebase/10.12.2/firebase-functions.js');
      root._functions = mod.getFunctions();
      root._httpsCallable = mod.httpsCallable;
    }
    var r = await root._httpsCallable(root._functions, 'renderPdf')({ template: 'packet', packet: packet, filename: filename });
    return (r && r.data) || {};
  }
  // The server's own sentence when it said why; anything else in plain words.
  function why(e) {
    return /failed-precondition|permission-denied|not-found/.test(String(e && e.code)) && e.message ? e.message : 'The packet couldn’t be made just now. Check your connection and try again.';
  }

  function warrantyPart(lead, job, facts) {
    var est = (root._customerEstimates || []).filter(function (e) { return e && facts.estimateId && e.id === facts.estimateId; })[0];
    if (!est) return { off: 'There’s no signed estimate to read the warranty from, so it’s left out.' };
    var t = typeof root._wcForPacket === 'function' ? root._wcForPacket(lead, est) : null;
    if (!t) return { off: 'The warranty couldn’t be loaded, so it’s left out. Close this and try again.' };
    if (t.yearsUnread) return { off: 'NBD Pro could not read the warranty years on the signed contract, so the warranty is left out. Make the certificate on its own, with the years from the contract.' };
    if (t.none) return { off: t.noWarranty ? 'This estimate carries no workmanship warranty, so there’s none to put in.' : 'The estimate doesn’t name a package, so its warranty can’t be read. It’s left out.' };
    var f = facts.jobId && job && lead.activeJobId && facts.jobId !== lead.activeJobId ? {} : filedCert(lead.warranty, t);
    if (f.mismatch) return { off: 'The certificate on file and the estimate name different packages, so the warranty is left out. File a new certificate first.' };
    return { terms: t, certNumber: f.same ? f.certNumber : '', installDate: f.installDate || installDay(lead, job), work: f.work || t.work, filed: f };
  }

  function draw(dlg, s) {
    var w = s.warranty, f = s.facts, on = s.photos.filter(function (p) { return p.on; }).length, LABEL = { before: 'Before', during: 'During', after: 'After', other: '' };
    dlg.querySelector('.jpk-body').innerHTML =
      f.warnings.map(function (x) { return '<div class="jpk-warn">' + esc(x) + '</div>'; }).join('') +
      '<h3>Receipt</h3><p>Job total ' + esc(f.total) + ', paid in full.</p><p class="jpk-m">' + f.payments.map(function (p) { return esc([p.amount, p.method, p.date].filter(Boolean).join(' · ')); }).join('<br>') + '</p>' +
      '<h3>Warranty</h3>' + (w.off ? '<p class="jpk-m">' + esc(w.off) + '</p>' :
        '<label class="jpk-check"><input type="checkbox" id="jpkW" checked>Include the warranty certificate</label>' +
        '<div id="jpkWBox"><p class="jpk-m">' + [w.terms.tierLabel, w.terms.workmanshipLine, w.terms.manufacturerLine].filter(Boolean).map(esc).join('<br>') + '</p>' +
        '<div class="jpk-two"><div><label class="cj-label" for="jpkDate">Install date</label><input class="cj-field" type="date" id="jpkDate" max="' + day(Date.now()) + '" value="' + esc(w.installDate) + '"></div>' +
        '<div><label class="cj-label" for="jpkWork">Work done</label><input class="cj-field" type="text" id="jpkWork" maxlength="120" value="' + esc(w.work) + '"></div></div></div>') +
      '<h3>Photos</h3>' + (s.photos.length ? '<p class="jpk-m"><span id="jpkN">' + on + '</span> of ' + s.photos.length + ' picked' + (s.sharedOnly ? '' : ', up to ' + f.maxPhotos) + '. Tap one to leave it out or put it in.</p><div class="jpk-pics">' +
        s.photos.map(function (p, i) { return '<button type="button" class="jpk-pic" data-i="' + i + '" aria-pressed="' + !!p.on + '" aria-label="' + esc([LABEL[p.phase], p.caption || p.location || 'Photo ' + (i + 1)].filter(Boolean).join(': ')) + '"><img loading="lazy" src="' + esc(p.thumb || p.url) + '" alt="">' + (LABEL[p.phase] ? '<span>' + LABEL[p.phase] + '</span>' : '') + '</button>'; }).join('') + '</div>'
        : '<p class="jpk-m">' + (s.sharedOnly ? 'No shared photo on this job is ready to print, so there’s no photo page. Share photos in the Photos tab to put them in.' : 'No photos on this job are ready to print, so there’s no photo page.') + '</p>') +
      '<p class="jpk-err" role="alert" id="jpkErr"></p>';
  }

  async function open() {
    var lead = root._currentLead;
    if (!lead || !lead.id || doc.querySelector('.jpk')) return;
    if (root.NBDRole && typeof root.NBDRole.guard === 'function' && !root.NBDRole.guard()) return;
    if (!doc.getElementById('jpkCss')) doc.head.appendChild(Object.assign(doc.createElement('link'), { id: 'jpkCss', rel: 'stylesheet', href: '/pro/css/job-packet.css?v=1' }));
    var jobId = root._focusJobId || lead.activeJobId || '';
    var job = ((root.NBDJobs && root.NBDJobs.forLead && root.NBDJobs.forLead(String(lead.id))) || []).filter(function (j) { return j && j.id === jobId; })[0] || null;
    var dlg = doc.createElement('dialog'), s = null, busy = false;
    dlg.className = 'jpk';
    dlg.setAttribute('aria-labelledby', 'jpkT');
    dlg.innerHTML = '<div class="jpk-in"><div class="jpk-head"><h2 id="jpkT">Paid-job packet</h2><button type="button" class="jpk-btn" data-x>Close</button></div>' +
      '<div class="jpk-body" aria-live="polite"><p>Checking the payments…</p></div>' +
      '<div class="jpk-foot" hidden><button type="button" class="jpk-btn jpk-go" data-go>Make the PDF</button></div></div>';
    dlg.addEventListener('close', function () { dlg.remove(); });
    dlg.addEventListener('click', function (ev) {
      var b = ev.target.closest('button');
      if (!b) return;
      if (b.hasAttribute('data-x')) dlg.close();
      else if (b.hasAttribute('data-go')) make();
      else if (b.hasAttribute('data-i')) {
        var p = s.photos[Number(b.getAttribute('data-i'))], n = s.photos.filter(function (x) { return x.on; }).length;
        if (!p.on && n >= s.facts.maxPhotos) { err('That’s the most photos one packet takes. Take one out first.'); return; }
        p.on = !p.on; b.setAttribute('aria-pressed', String(p.on)); err('');
        doc.getElementById('jpkN').textContent = n + (p.on ? 1 : -1);
      }
    });
    dlg.addEventListener('change', function (ev) { if (ev.target.id === 'jpkW') doc.getElementById('jpkWBox').hidden = !ev.target.checked; });
    function err(m) { var e = doc.getElementById('jpkErr'); if (e) { e.textContent = m; if (m) e.scrollIntoView({ block: 'nearest' }); } }

    async function make() {
      if (busy) return;
      var box = doc.getElementById('jpkW'), w = null;
      if (box && box.checked) {
        var date = doc.getElementById('jpkDate').value, work = doc.getElementById('jpkWork').value.trim(), f = s.warranty.filed;
        if (!date) { err('Add the install date, because the warranty starts on it.'); doc.getElementById('jpkDate').focus(); return; }
        // A changed date or job is a new certificate, so it gets its own number.
        w = Object.assign({}, s.warranty.terms, { installDate: date, work: work, certNumber: f.installDate === date && f.work === work ? s.warranty.certNumber : '' });
      }
      busy = true; err('');
      var go = dlg.querySelector('[data-go]');
      go.disabled = true; go.textContent = 'Making the PDF…';
      try {
        var who = [lead.firstName, lead.lastName].filter(Boolean).join(' ') || lead.name || 'customer';
        var file = 'Paid-job-packet-' + who.replace(/[^A-Za-z0-9]+/g, '-').slice(0, 40) + '.pdf';
        if (typeof root._tenantFileName === 'function') file = await root._tenantFileName(file);
        var out = await call({ leadId: lead.id, jobId: jobId, prefix: typeof root._tenantIdPrefix === 'function' ? await root._tenantIdPrefix() : '', repName: (root._user && root._user.displayName) || '', warranty: w,
          photos: s.photos.filter(function (p) { return p.on; }).map(function (p) { return { id: p.id, url: p.url, phase: p.phase, caption: p.caption, location: p.location, date: p.date }; }) }, file);
        if (!out.url) throw new Error('no url');
        dlg.close();
        if (root.NBDDocViewer && typeof root.NBDDocViewer.open === 'function') root.NBDDocViewer.open({ url: out.url, title: 'Paid-job packet: ' + who, filename: out.filename || file });
        else root.open(out.url, '_blank', 'noopener');
        toast('The packet is ready. It hasn’t been sent to the customer.', 'success');
      } catch (e) { console.warn('[job-packet]', e && (e.code || e.message)); err(why(e)); }
      busy = false; go.disabled = false; go.textContent = 'Make the PDF';
    }

    doc.body.appendChild(dlg);
    dlg.showModal();
    try {
      var SL = root.ScriptLoader, bundles = Promise.all(['warranty', 'photos'].map(function (b) { return Promise.resolve(SL && SL.loadBundle(b)).catch(function () {}); }));
      if (root._companyProfileLoaded !== true && typeof root._loadCompanyProfile === 'function') await root._loadCompanyProfile();
      var facts = (await call({ leadId: lead.id, jobId: jobId, check: true })).packet;
      if (!facts) throw new Error('no answer');
      await bundles;
      if (!dlg.isConnected) return;
      var REG = root.__NBD_CALL_REGISTRY || {}, sharedOnly = !!(root.NBDFlags && root.NBDFlags.enabled('photoNumbers'));
      s = { facts: facts, sharedOnly: sharedOnly, warranty: warrantyPart(lead, job, facts), photos: pickPhotos(root._customerPhotos, { max: facts.maxPhotos, sharedOnly: sharedOnly, jobId: facts.jobId,
        imageUrl: REG._photoReportImageUrl, caption: function (p) { return root._photoReportCaption ? root._photoReportCaption(p, 'homeowner') : ''; }, dateLabel: root._photoReportDateLabel, compare: root._comparePhotoReportOrder }) };
      draw(dlg, s);
      dlg.querySelector('.jpk-foot').hidden = false;
    } catch (e) {
      console.warn('[job-packet]', e && (e.code || e.message));
      if (dlg.isConnected) dlg.querySelector('.jpk-body').innerHTML = '<p class="jpk-err" role="alert">' + esc(why(e)) + '</p>';
    }
  }

  api.open = open;
  root.NBDJobPacket = api;
})(typeof window !== 'undefined' ? window : null);

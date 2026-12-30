/**
 * job-pdfs.js: "Job PDFs" on the customer page, right under the crew sheet and the material order (ADD-50, 2026-12-29).
 *
 * One button for each PDF this job can give today:
 *   - the crew sheet, once an estimate is signed;
 *   - one packet for each saved insurance supplement: the letter, its lines and its numbered photos.
 *
 * The server makes them (functions/job-paper-pdf.js): this file sends which customer and which paper, never the words.
 * Each one is kept in the customer's Documents. Nothing is sent to anyone.
 *
 * When the server can't make one, the page the browser has always printed opens instead (the build scope, the
 * supplement letter) and says so. When the server says no, its reason shows and nothing opens.
 *
 * Loaded by production.js only where flag crewSupplementPdfs is on; the server checks the same flag and who is asking.
 * tests/crew-and-supplement-pdfs-2026-12-29.test.js.
 */
(function (root) {
  'use strict';
  if (!root || !root.document || root.NBDJobPdfs) return;

  const FLAG = 'crewSupplementPdfs';
  const doc = root.document;
  const str = (v) => (v === null || v === undefined ? '' : String(v)).trim();
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toast = (m, k) => { if (typeof root.showToast === 'function') root.showToast(m, k); };
  const on = () => !!(root.NBDFlags && typeof root.NBDFlags.enabled === 'function' && root.NBDFlags.enabled(FLAG));
  const S = { leadId: '', sups: [], busy: false, said: '' };

  const leadOf = () => root._leadDoc || root._currentLead || {};
  function signedEstimate() {
    const R = root.NBDCustomerEstimateRows, lead = leadOf();
    const list = (root._customerEstimates || []).filter((e) => e && !e.deleted && R && R.hasSignedPrice(e));
    return list.find((e) => e.id === lead.primaryEstimateId) || list.sort((a, b) => Number(b.signedPrice.at) - Number(a.signedPrice.at))[0] || null;
  }

  /** This customer's saved supplements. A rep reads their own, the office the company's (firestore.rules /supplements). */
  async function loadSupplements(leadId) {
    const c = root._userClaims || {}, uid = (root._user && root._user.uid) || '', w = root.where;
    if (!leadId || !uid || !root.getDocs || !w) return [];
    const staff = (c.role === 'company_admin' || c.role === 'manager') && c.companyId;
    try {
      const snap = await root.getDocs(root.query(root.collection(root.db, 'supplements'), w('leadId', '==', leadId), ...(c.role === 'admin' ? [] : [staff ? w('companyId', '==', c.companyId) : w('userId', '==', uid)])));
      return snap.docs.map((d) => Object.assign({}, d.data(), { id: d.id })).filter((s) => s.deleted !== true).sort((a, b) => (a.version || 0) - (b.version || 0));
    } catch (e) { console.warn('[job-pdfs] supplements did not load:', e && e.message); return []; }
  }

  async function render() {
    const host = doc.getElementById('signedPaperwork') || doc.getElementById('productionPanel'), leadId = str(root._customerId);
    let el = doc.getElementById('jobPdfs');
    if (!on() || !host || !host.parentNode || !leadId || (root._userClaims || {}).role === 'viewer') { if (el) el.hidden = true; return; }
    if (S.leadId !== leadId) S.said = '';
    S.leadId = leadId;
    S.sups = await loadSupplements(leadId);
    if (str(root._customerId) !== leadId) return;
    el = doc.getElementById('jobPdfs');
    if (!el) { el = doc.createElement('div'); el.className = 'panel'; el.id = 'jobPdfs'; }
    const at = doc.getElementById('signedPaperwork') || host;
    if (at.nextSibling !== el) at.parentNode.insertBefore(el, at.nextSibling);
    paint();
  }
  function paint() {
    const el = doc.getElementById('jobPdfs');
    if (!el) return;
    const est = signedEstimate(), off = S.busy ? ' disabled' : '';
    const b = (kind, id, label) => '<button type="button" class="btn btn-ghost pr-small" data-jp="' + kind + '" data-jp-id="' + esc(id) + '"' + off + '>' + esc(label) + '</button>';
    el.hidden = !est && !S.sups.length;
    el.innerHTML = '<div class="panel-head pr-head"><div class="panel-title">Job PDFs</div></div><div class="pr-row">'
      + (est ? b('crewSheet', est.id, 'Crew sheet PDF') : '')
      + S.sups.map((s) => b('supplement', s.id, 'Supplement #' + (s.version || 1) + ' packet PDF')).join('') + '</div>'
      + '<div class="pr-muted">Each one is saved in Documents. Nothing is sent. The crew sheet carries no prices and no homeowner phone or email.</div>'
      + '<div class="pr-msg" data-jp-msg aria-live="polite">' + esc(S.said) + '</div>';
  }

  async function call(kind, id) {
    if (!root._functions || !root._httpsCallable) {
      const mod = await import('/assets/vendor/firebase/10.12.2/firebase-functions.js');
      root._functions = mod.getFunctions(); root._httpsCallable = mod.httpsCallable;
    }
    const base = kind === 'crewSheet' ? 'Crew-Sheet' : 'Supplement-Packet';
    const name = base + '-' + (str(leadOf().address).replace(/[^A-Za-z0-9]+/g, '-').slice(0, 40) || 'job') + '.pdf';
    const filename = root._tenantFileName ? await root._tenantFileName(name) : name;
    const job = { leadId: S.leadId };
    job[kind === 'crewSheet' ? 'estimateId' : 'supplementId'] = id;
    const r = await root._httpsCallable(root._functions, 'renderPdf')({ template: kind, job, filename });
    const d = r && r.data;
    if (!d || !d.ok || !d.url) throw new Error('no PDF came back');
    return d;
  }
  /** Did the server refuse this one, for a reason the person can act on? */
  const refused = (e) => /(failed-precondition|permission-denied|not-found|invalid-argument|unauthenticated|resource-exhausted)$/.test(str(e && e.code));

  // The house fall-back: the page the browser prints today.
  async function browserCopy(kind, id) {
    if (kind === 'crewSheet') {
      if (!root.NBDMaterials || !(await root.NBDMaterials.ready())) return 'The estimate files did not load. Check your connection and try again.';
      const V = root.EstimateV2UI;
      return V && V.openBuildScope ? V.openBuildScope(signedEstimate(), leadOf(), { fallback: true }) : 'The build scope did not load. Refresh the page and try again.';
    }
    const sup = S.sups.find((s) => s.id === id), est = (root._customerEstimates || []).find((e) => sup && e.id === sup.parentEstimateId) || {}, lead = leadOf(), ins = est.insurance || {}, c = est.claim || {};
    if (!root.EstimateSupplement || !root.EstimateFinalization || !root.NBDClaimWording) await root.ScriptLoader.loadBundle('estimates');
    if (!sup || !root.EstimateSupplement || !root.NBDDocViewer) return 'The supplement letter did not load. Check your connection and try again.';
    const letter = root.EstimateSupplement.formatSupplementLetter(Object.assign({ addedItems: [], modifiedItems: [], deltaPct: 0 }, sup), {
      customer: { name: str(est.customerName) || [lead.firstName, lead.lastName].filter(Boolean).join(' '), address: str(est.customerAddress || est.addr || lead.address) },
      claim: { carrier: str(ins.carrier || est.insCarrier || c.carrier || lead.insCarrier), number: str(ins.claimNumber || est.claimNumber || c.number || lead.claimNumber),
        adjuster: str(ins.adjuster || est.adjuster || c.adjuster || lead.adjusterName), dateOfLoss: str(ins.dateOfLoss || est.dateOfLoss || c.dateOfLoss || lead.dateOfLoss) },
      estimate: { preparedBy: str(est.preparedBy) },
    });
    root.NBDDocViewer.open({ title: 'Supplement #' + (sup.version || 1), html: letter.html });
    return '';
  }

  async function make(kind, id) {
    if (S.busy) return;
    if (root.NBDRole && typeof root.NBDRole.guard === 'function' && !root.NBDRole.guard()) return;
    S.busy = true; S.said = 'Making the PDF…';
    paint();
    let said = '';
    try {
      const d = await call(kind, id);
      const title = kind === 'crewSheet' ? 'Crew sheet' : 'Supplement packet';
      if (root.NBDDocViewer && typeof root.NBDDocViewer.open === 'function') root.NBDDocViewer.open({ url: d.url, title, filename: d.filename });
      else root.open(d.url, '_blank', 'noopener');
      said = (d.notes || []).concat(d.filedId ? [] : ['It is not saved in Documents. Download it, or make it again.']).join(' ');
      toast(d.filedId ? title + ' saved in Documents ✓' : title + ' is ready', 'success');
      if (d.filedId && root.NBDCustomerDocs && typeof root.NBDCustomerDocs.refresh === 'function') root.NBDCustomerDocs.refresh();
    } catch (e) {
      console.warn('[job-pdfs]', e && (e.code || e.message));
      if (refused(e)) said = str(e.message) || 'That PDF can’t be made right now.';
      else {
        try { said = (await browserCopy(kind, id)) || 'The server could not make the PDF, so this is the page your browser prints. It is not saved in Documents.'; }
        catch (x) { said = 'That did not work. Check your connection and try again.'; console.warn('[job-pdfs] browser copy failed:', x && x.message); }
      }
    }
    S.busy = false; S.said = said;
    paint();
  }

  doc.addEventListener('click', (ev) => {
    const t = ev.target && ev.target.closest && ev.target.closest('[data-jp]');
    if (t) make(t.dataset.jp, t.dataset.jpId);
  });

  root.NBDJobPdfs = { render, make, _s: S };
})(typeof window !== 'undefined' ? window : null);

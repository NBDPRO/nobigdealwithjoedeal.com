/**
 * NBD Home Solutions - Document Generation Engine
 *
 * Professional document generator for roofing/exterior contracting CRM.
 * Generates magazine-quality branded documents as HTML that can be printed to PDF.
 *
 * Exposes: window.NBDDocGen
 */

/**
 * Core NBD Document Generator
 * @namespace window.NBDDocGen
 */
let _NBD_DG_DELEGATE_BOUND; // module-local (globals Tranche 1 — was window.*)
window.NBDDocGen = {
  // ============================================================================
  // SECTION 1: CONSTANTS & CONFIGURATION
  // ============================================================================

  // NBD's company signer on every document it signs (contracts, liens, work
  // authorizations, change orders, payment agreements, notices). Joe 2026-12-19:
  // the LLC signs through its Managing Member, never "Owner". Other tenants keep
  // "Authorized <seal> Representative".
  NBD_REP_SIGNER: 'Jonathan Deal, Managing Member, No Big Deal Solutions LLC',

  /**
   * Company branding and contact information
   */
  COMPANY: {
    name: 'No Big Deal Home Solutions',
    phone: '(859) 420-7382',
    email: 'info@nobigdealwithjoedeal.com',
    // Zelle has its own pair (Jo, 2026-10-04) — the documents email stays
    // info@. company-profile.js brand.contact.zelle*; functions/zelle-contact.js.
    zelleEmail: 'jd@nobigdealwithjoedeal.com',
    zellePhone: '(859) 420-7382', // NBD COMPANY default — _resolveCompany() blanks it for any other tenant
    website: 'nobigdealwithjoedeal.com',
    tagline: 'No Big Deal — We\'ve Got You Covered',
    address: '', // Optional
    colors: {
      // NBD DOCUMENT STANDARD, locked 2026-09-07 — measured off the master logo
      // artwork. Keep in step with company-profile.js brand.colors; this object
      // is only the fallback for when the profile has not resolved yet.
      primary: '#1A3057',    // Navy — logo wordmark and roof
      secondary: '#12223D',  // Navy-deep — gradients, dark bars
      accent: '#BD5728',     // Orange — the logo's rust, clears WCAG AA
      lightGray: '#f5f5f5',
      borderGray: '#ddd',
      grey: '#4C4C4D',       // Captions, labels
      rule: '#DFE2E7',       // Hairlines, table borders
      wash: '#F6F7F8'        // Zebra rows, panel fills
    }
  },

  /**
   * Resolve the active tenant's branding into the COMPANY shape this
   * generator renders from (Phase B — TenantContext). EVERY tenant, NBD
   * included, now renders from companyProfile.brand via window._brand()
   * (docs/pro/js/company-profile.js) — the profile is the single source of
   * truth, so editing it changes documents. Falls back to the NBD base
   * whenever the resolver isn't loaded or errors.
   *
   * The fallback differs by tenant, and that difference is the security
   * property (review M1):
   *   NBD      → falls back to base.*  (it IS NBD; inheriting its own values
   *              cannot be a cross-tenant leak)
   *   non-NBD  → falls back to BLANK, never base.*  — a partially-configured
   *              tenant must not inherit NBD's phone/email/website/logo/
   *              tagline onto its documents.
   * colors are cosmetic and may inherit either way.
   *
   * NBD renders byte-identically because the brand defaults carry exactly the
   * base values (email info@, the document tagline, no address).
   */
  _resolveCompany() {
    // NBD's Zelle pair is the default ONLY for the NBD platform tenant
    // (company-profile.js _isNbdPlatformTenant — companyId, not brand
    // strings). Any other identity gets '' unless its own brand set one.
    let platform = false;
    try { platform = typeof window !== 'undefined' && typeof window._isNbdPlatformTenant === 'function' && window._isNbdPlatformTenant() === true; } catch (_) { platform = false; }
    const base = platform ? this.COMPANY : Object.assign({}, this.COMPANY, { zelleEmail: '', zellePhone: '' });
    try {
      const b = (typeof window !== 'undefined' && window._brand) ? window._brand() : null;
      // A signed-in company that never set a legal name is still another
      // company (notPlatform, company-profile.js): it takes the tenant
      // branch with blank fallbacks, never NBD's base (Lincoln, 2026-12-25).
      if (b && (b.legalName || b.notPlatform)) {
        const isNbd = !b.notPlatform && b.legalName === base.name;
        const c = b.colors || {};
        const contact = b.contact || {};
        const fb = isNbd
          ? base
          : { phone: '', email: '', website: '', tagline: '', address: '', zelleEmail: '', zellePhone: '' };
        return {
          name:    b.legalName || b.displayName || '',
          phone:   contact.phone   || fb.phone,
          email:   contact.email   || fb.email,
          // Where Zelle goes. A tenant that set none gets '' and the
          // templates fall back to `email`, as they always did.
          // An NBD-named brand from another identity carries NBD's merged
          // defaults in `contact`, so it gets no Zelle pair at all.
          zelleEmail: (isNbd && !platform) ? '' : (contact.zelleEmail || fb.zelleEmail || ''),
          zellePhone: (isNbd && !platform) ? '' : (contact.zellePhone || fb.zellePhone || ''),
          website: contact.website || fb.website,
          tagline: b.tagline       || fb.tagline,
          address: contact.address || fb.address,
          // NBD keeps logoUrl null so _logoSrc serves the INLINE data URI it
          // always has. brand.logoUrl is a remote URL, and a remote fetch is
          // exactly what can fail mid-PDF-render. A tenant uses its own or none.
          logoUrl: isNbd ? null : (b.logoUrl || null),
          colors: {
            primary:    c.primary    || base.colors.primary,
            secondary:  c.secondary  || base.colors.secondary,
            accent:     c.accent     || base.colors.accent,
            lightGray:  base.colors.lightGray,
            borderGray: base.colors.borderGray
          }
        };
      }
    } catch (_) { /* fall back to NBD base */ }
    return base;
  },

  /**
   * Which law this document is written under (2026-09-27, KY SB 153).
   * ky-insurance-law.js (window.NBDJurisdiction) decides; this only gathers
   * the job facts from the document data and the lead it belongs to. A
   * classification doc pre-flight already stamped on `data.jurisdiction` is
   * OR-ed in — never trusted to turn a Kentucky signal off (fail closed).
   * Returns null only when the module did not load.
   */
  _jurisdiction(data) {
    const J = (typeof window !== 'undefined') && window.NBDJurisdiction;
    if (!J) return null;
    let d = data || {};
    // "Preview blank template" fills empty fields with bracket placeholders ('[Claim #]', '[Carrier]', '[123 Main St,
    // City, State]'). They are display text, not facts: read as facts they made every blank preview an insurance job of
    // unknown state. Blank them here so the lead's own facts (window._leadDoc below: state, address, job type, claim)
    // decide, so a Kentucky cash lead previews as Kentucky cash; no facts at all = unknown.
    if (d._isBlankPreview) {
      d = Object.assign({}, d, { jurisdiction: null });
      ['address', 'homeownerAddress', 'propertyAddress', 'projectAddress', 'state', 'zip', 'jobType', 'claimNumber',
        'insCarrier', 'insuranceCarrier', 'insuranceCompany'].forEach((k) => {
        if (/^\s*\[[^\]]*\]\s*$/.test(String(d[k] == null ? '' : d[k]))) d[k] = '';
      });
    }
    let lead = {};
    try {
      const leadId = d.leadId || (d.customer && d.customer.id) || null;
      const cur = window._leadDoc || null;
      if (cur && (!leadId || cur.id === leadId || !cur.id)) lead = cur;
      else if (leadId && Array.isArray(window._leads)) lead = window._leads.find(l => l && l.id === leadId) || {};
    } catch (_) { lead = {}; }
    const j = J.classify({
      address: d.address || d.homeownerAddress || d.propertyAddress || d.projectAddress || lead.address || '',
      zip: d.zip || lead.zip || '',
      state: d.state || lead.state || '',
      jobType: d.jobType || lead.jobType || '',
      mode: d.mode || d.jobMode || '',
      claimNumber: d.claimNumber || lead.claimNumber || '',
      insuranceCarrier: d.insuranceCompany || d.insuranceCarrier || lead.insuranceCarrier || '',
      insCarrier: d.insCarrier || lead.insCarrier || '',
      isInsuranceJob: d.isInsuranceJob === true,
      isInsurance: d.isInsurance === true
    });
    const s = (d.jurisdiction && typeof d.jurisdiction === 'object') ? d.jurisdiction : null;
    if (s) {
      j.kentucky = j.kentucky || s.kentucky === true;
      j.insurance = j.insurance || s.insurance === true;
      j.kyInsurance = j.kyInsurance || s.kyInsurance === true || (j.insurance && j.kentucky);
      j.aobBarred = j.aobBarred || s.aobBarred === true || j.kentucky || j.kyInsurance;
      if (j.kentucky) j.state = 'KY';
    }
    return j;
  },

  /**
   * The contractor address a KY insurance contract / cancellation form must
   * print: brand.contact.mailingAddress ("Mailing Address (one line)"), the
   * tenant's own (window._brand() never inherits another tenant's). Never
   * businessAddress — that is the letterhead/microsite field, and Jo's rule
   * (2026-09-27) is that the address prints only where the law requires it.
   */
  _contractorPhysicalAddress(cp) {
    const J = (typeof window !== 'undefined') && window.NBDJurisdiction;
    if (!J) return '';
    let fromBrand = '';
    try { fromBrand = J.contractorMailingAddress(window._brand ? window._brand() : null); } catch (_) { fromBrand = ''; }
    const p = cp || (window._legal ? window._legal() : (window._companyProfile || {}));
    return fromBrand || J.contractorMailingAddress(p);
  },

  /**
   * Feature flag docEvidenceFoundation (default OFF, per person): the fail-closed
   * send check below, and the server evidence write for an in-person signing.
   */
  _docEvidenceOn() {
    return !!(typeof window !== 'undefined' && window.NBDFlags && typeof window.NBDFlags.enabled === 'function'
      && window.NBDFlags.enabled('docEvidenceFoundation'));
  },

  /**
   * Feature flag docAtticAckV1 (default OFF, per person): the attic acknowledgment and its gate.
   */
  _atticOn() {
    return !!(typeof window !== 'undefined' && window.NBDAtticAck && window.NBDFlags && typeof window.NBDFlags.enabled === 'function'
      && window.NBDFlags.enabled('docAtticAckV1'));
  },

  /**
   * No contract while a quote has two options and no pick (J-135, 2026-12-30; the server refuses too, functions/two-option-gate.js).
   * Its price would be the job value from before the quote, or none. A quote with a price on file, the primary one, is fine.
   * -> the words to refuse it with, or ''.
   */
  async _pickGate(type, data) {
    if ((data && data._isBlankPreview) || ['contract', 'proposal', 'work_authorization', 'payment_agreement', 'invoice'].indexOf(type) === -1) return '';
    const paper = ['payment_agreement', 'invoice'].indexOf(type) === -1 ? 'contract' : 'bill';
    const R = window.NBDCustomerEstimateRows;
    const leadId = (data && (data.leadId || (data.customer && data.customer.id))) || window._customerId || null;
    if (!leadId || !R || typeof R.pickState !== 'function') return '';
    const all = {};
    [window._estimates, window._customerEstimates].forEach((list) => (list || []).forEach((e) => { if (e && e.id && e.leadId === leadId && !e.deleted) all[e.id] = e; }));
    const rows = Object.keys(all).map((k) => all[k]);
    const open = rows.filter((e) => (R.pickState(e) || {}).open);
    if (!open.length) {
      // Picked already. If the pick was switched since this page loaded, the price in hand is the other option's.
      for (const e of rows.filter((x) => this._pickOf(x))) {
        const now = await this._pickNow(e);
        if (now && now.id !== this._pickOf(e).id) return 'The pick on this quote changed. Reload the page, so the ' + paper + ' carries that price.';
      }
      return '';
    }
    // They may have picked since this page loaded. The price in hand is then still the old one.
    try {
      const s = await window.getDoc(window.doc(window.db, 'estimates', open[0].id));
      if (s && s.exists() && (R.pickState(s.data()) || {}).open === false) return 'The customer just picked an option on this quote. Reload the page, so the ' + paper + ' carries that price.';
    } catch (_) { /* unreadable: still not picked, as far as this page knows */ }
    const lead = [window._currentLead, window._leadDoc].concat(window._leads || []).find((l) => l && l.id === leadId) || {};
    const primary = lead.primaryEstimateId ? all[lead.primaryEstimateId] : null;
    if (primary && R.estimateValue(primary) > 0) return '';
    return 'This quote still has two options, and no one has picked. Record the pick on the quote first, so the ' + paper + ' carries the right price.';
  },

  _pickOf(e) { return (((e || {}).quickQuote || {}).twoOptions || {}).picked || null; },
  /** The pick as it is saved now; null when it can't be read in 4 seconds (no signal), and this page's own copy answers. */
  async _pickNow(e) {
    try {
      const s = await Promise.race([window.getDoc(window.doc(window.db, 'estimates', e.id)), new Promise((r) => setTimeout(r, 4000))]);
      return s && s.exists() ? this._pickOf(s.data()) : null;
    } catch (_) { return null; }
  },

  /**
   * A saved contract opened again to be signed on this phone: not before the customer picks an option, and not one from
   * before the pick. Asked before the pads open, so nobody signs a paper that is then thrown away; in-person-signing-logic.js
   * refuses it on its own. -> the words to stop it with, or ''. No signal: this page's own copy of the quotes answers.
   */
  async _signGate(type, leadId, madeAt) {
    if (type !== 'contract' && type !== 'proposal') return '';
    const wait = await this._pickGate(type, { leadId });
    if (wait) return wait;
    const all = {};
    [window._estimates, window._customerEstimates].forEach((list) => (list || []).forEach((e) => { if (e && e.id && e.leadId === leadId && !e.deleted) all[e.id] = e; }));
    const lead = [window._currentLead, window._leadDoc].concat(window._leads || []).find((l) => l && l.id === leadId) || {};
    const main = all[lead.primaryEstimateId], R = window.NBDCustomerEstimateRows;
    const rows = Object.keys(all).map((k) => all[k]).filter((e) => this._pickOf(e) && (e === main || !main || !R || !(R.estimateValue(main) > 0)));
    const made = madeAt instanceof Date ? madeAt.getTime() : Number(madeAt) || 0;
    for (const e of rows) {
      const p = (await this._pickNow(e)) || this._pickOf(e);
      if (!(made >= Number(p.atMs || 0))) return 'This ' + type + ' was made before the customer\u2019s pick, so it may show the wrong price. Generate it again, then sign that one.';
    }
    return '';
  },

  /**
   * Client side of the re-roof gate (UX only: functions/attic-gate.js decide() is the gate). A re-roof contract is
   * not generated for signing until the signed attic form, the signed not-inspected page or an owner override exists.
   * What the browser cannot read (an override it may not list) counts as "unknown", never as a refusal: the server decides.
   * Returns true when clear to go.
   */
  async _atticGate(type, data) {
    if (!this._atticOn() || (data && data._isBlankPreview)) return true;
    if (['contract', 'proposal', 'work_authorization'].indexOf(type) === -1) return true;
    const AA = window.NBDAtticAck;
    const leadId = (data && (data.leadId || (data.customer && data.customer.id))) || window._customerId || null;
    if (!leadId || !window.db || !window.getDocs || !window.collection || !window.query || !window.where) return true;
    const lead = (window._leadDoc && window._leadDoc.id === leadId) ? window._leadDoc : (window._leadDoc || {});
    let est = null;
    try {
      if (lead.primaryEstimateId && window.getDoc && window.doc) {
        const es = await window.getDoc(window.doc(window.db, 'estimates', lead.primaryEstimateId));
        est = es && es.exists && es.exists() ? es.data() : null;
      }
    } catch (_) { est = null; }
    const scope = AA.effectiveScope(lead, est);
    if (!AA.needsForm(scope)) {
      if (scope === 'repair' && typeof showToast === 'function') showToast('A repair does not need the attic form, but it can be offered. Use Attic check in the document menu.', 'warning');
      return true;
    }
    let signedForm = false;
    try {
      for (const t of AA.DOC_TYPES) {
        const snap = await window.getDocs(window.query(window.collection(window.db, 'leads', leadId, 'documents'), window.where('type', '==', t)));
        snap.forEach((d) => { const r = d.data(); if (AA.isSignedForm(r) && r.atticAckResult && r.atticAckResult.complete === true) signedForm = true; });
      }
    } catch (_) { return true; /* unreadable: the server gate decides */ }
    let override = false;
    if (!signedForm) {
      try {
        const ov = await window.getDocs(window.query(window.collection(window.db, 'attic_overrides'), window.where('leadId', '==', leadId)));
        override = !ov.empty;
      } catch (_) { override = true; /* a rep cannot list overrides: the server decides */ }
    }
    const g = AA.gate({ scope, signedForm, override });
    if (g.satisfied) return true;
    // Grok QA 2026-12-20: the refusal named no way forward. It now carries a
    // button: on this customer's page it opens the Attic check panel, anywhere
    // else (the dashboard) it opens the customer's page, where the panel lives.
    if (typeof showToast === 'function') {
      const onPage = window._customerId === leadId && window.NBDAtticPanel && typeof window.NBDAtticPanel.open === 'function';
      showToast({
        message: g.message,
        type: 'error',
        duration: 12000,
        undoText: 'Open Attic check',
        undoAction: () => {
          if (onPage) { window.NBDAtticPanel.open(); return; }
          window.location.href = '/pro/customer.html?id=' + encodeURIComponent(leadId) + '#attic';
        },
      });
    } else console.error(g.message);
    return false;
  },

  /**
   * Warranty certificate (flag docAtticAckV1): when the signed attic form shows a declined recommendation, or the attic was
   * not inspected, the certificate prints the packet's WAR-2 attic line with the form date. Only that line.
   */
  async _atticWarrantyLine(data) {
    try {
      if (!this._atticOn() || !data || data._isBlankPreview) return;
      const AA = window.NBDAtticAck;
      const leadId = data.leadId || window._customerId || null;
      if (!leadId || !window.db || !window.getDocs || !window.collection || !window.query || !window.where) return;
      let res = null;
      for (const t of AA.DOC_TYPES) {
        const snap = await window.getDocs(window.query(window.collection(window.db, 'leads', leadId, 'documents'), window.where('type', '==', t)));
        snap.forEach((d) => { const r = d.data(); if (AA.isSignedForm(r) && r.atticAckResult && r.atticAckResult.complete === true && !res) res = r.atticAckResult; });
      }
      let when = res && res.formDateMs ? new Date(res.formDateMs) : null;
      const lead = window._leadDoc || {};
      if (!res && lead.atticCheck && lead.atticCheck.status === 'not_inspected') { res = { notInspected: true }; when = lead.atticCheck.recordedAt ? new Date(lead.atticCheck.recordedAt) : null; }
      if (!res || !AA.needsWarrantyExclusion(res)) return;
      const day = when && !isNaN(when.getTime()) ? when.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }) : '';
      if (day) data.atticExclusionLine = AA.warrantyLine(day);
    } catch (_) { /* a missing line is never a reason to stop the certificate */ }
  },

  /**
   * Fail-closed send check (flag docEvidenceFoundation): a contract-class document with
   * a blank price, address, homeowner name, mailing address, legal entity name, start or
   * completion, or a leftover [Placeholder] / {{token}} is refused with a plain list of
   * what is missing (the rules live in doc-send-checks.js, shared with the server).
   * `html` is the rendered document when there is one. Returns true when clear to go.
   */
  _docSendGate(type, data, html) {
    const C = (typeof window !== 'undefined') && window.NBDDocSendChecks;
    // The attic form prints Company Profile's atticFreeCheckDays; an unset number refuses it (never an invented number).
    if (html && (type === 'attic_acknowledgment' || type === 'attic_not_inspected') && String(html).indexOf('{{atticFreeCheckDays}}') !== -1) {
      const m = 'Set atticFreeCheckDays in Company Profile.';
      if (typeof showToast === 'function') showToast(m, 'error'); else console.error(m);
      return false;
    }
    // Either flag turns the check on: a contract that prints the clause set v1 is refused while a clause number is unset.
    // Flag docClauseSetV1 on but the clause wording (or the cancel packet module) did not load: refuse a contract-class
    // document with a clear message. The render fell back to the full legacy text; nothing goes out unchecked.
    if (this._clauseV1Wanted() && !this._clauseV1On() && !(data && data._isBlankPreview)
        && ['contract', 'proposal', 'work_authorization', 'estimate_esign'].indexOf(type) !== -1) {
      const m = 'The clause wording did not load. Reload the page and try again. Nothing was sent.';
      if (typeof showToast === 'function') showToast(m, 'error'); else console.error(m);
      return false;
    }
    if ((!this._docEvidenceOn() && !this._clauseV1On()) || (data && data._isBlankPreview)) return true;
    if (!C) {
      // Flag ON but the checks module did not load (review 2026-11-18): do NOT let a contract through
      // unchecked. The server runs the same check, but a clear message here beats a late refusal.
      if (['contract', 'proposal', 'work_authorization', 'estimate_esign'].indexOf(type) === -1) return true;
      const miss = 'The pre-send document check did not load. Reload the page and try again.';
      if (typeof showToast === 'function') showToast(miss, 'error'); else console.error(miss);
      return false;
    }
    if (!C.isContractClass(type)) return true;
    const d = data || {};
    const J = window.NBDJurisdiction;
    const brand = (window._brand ? window._brand() : null) || {};
    const rawPrice = d.contractPrice || d.totalPrice || d.total || d.jobTotal || (d.estimate && d.estimate.grandTotal);
    const n = Number(String(rawPrice == null ? '' : rawPrice).replace(/[^0-9.\-]/g, ''));
    const priceCents = Number.isFinite(n) && n > 0 ? Math.round(n * 100) : null;
    // A key the form never set falls back to the template's own wording ("Upon contract
    // execution", "5-7 business days"), which prints; only a key set to blank prints a blank.
    const set = (k) => (Object.prototype.hasOwnProperty.call(d, k) ? d[k] : 'template default');
    const gaps = C.contractGaps({
      type, priceCents,
      address: d.homeownerAddress || d.address || d.propertyAddress || (d.customer && d.customer.address),
      homeownerName: d.homeownerName || d.customerName || (d.customer && d.customer.name),
      mailingAddress: this._contractorPhysicalAddress(d.companyProfile),
      needsMailingAddress: type === 'contract' || type === 'proposal' || !!(J && html && J.hasCancelPacket && J.hasCancelPacket(html)),
      entityName: brand.entityName,
      state: (() => { try { const jj = this._jurisdiction(d); return (jj && jj.state) || ''; } catch (_) { return ''; } })(),
      startDate: set('startDate'), estimatedCompletion: set('estimatedCompletion'),
      text: html || '',
      clauseConfigMissing: this._clauseV1On() && window.NBDClauseSet.PT_FIELDS.filter((f) => String(html || '').indexOf('{{' + f + '}}') !== -1),
      // Co-owners (flag docClauseSetV1, Q52): when the lead lists a second owner, the signers must include the co-owner.
      // Checked once the signers are known (the pre-flight asks the generator before it attaches them).
      ...(this._signEaseOn() && Array.isArray(d.signers)
        ? { secondOwnerName: d.secondOwnerName || ((window._currentLead || window._leadDoc || {}).secondOwnerName) || '',
            signerRoles: d.signers.map((s) => s && s.role) } : {}),
    });
    if (!gaps.length) return true;
    const msg = C.describeGaps(gaps);
    if (typeof showToast === 'function') showToast(msg, 'error'); else console.error(msg);
    return false;
  },

  /**
   * In-person consent (flag docClauseSetV1, Jo's decision Q62): the tick the homeowner makes before drawing on a
   * contract-class document, with the registry's ESIGN-1 sentence. null = not asked (flag off, not contract class, no
   * homeowner signer, or the wording did not load), and then nothing about signing changes.
   */
  _inPersonConsentFor(type, signers) {
    if (!this._paperFooterWanted(type)) return null;
    if (!Array.isArray(signers) || !signers.some((s) => s && s.role === 'homeowner')) return null;
    const CS = window.NBDClauseSet;
    if (!CS || typeof CS.esignConsentText !== 'function') return null;
    let isNbd = true;
    try { isNbd = this._nbdGate().isNbd !== false; } catch (_) { isNbd = true; }
    const t = CS.esignConsentText(isNbd);
    return t ? { label: 'I agree to sign electronically', text: t } : null;
  },

  /** Flag docClauseSetV1 (Q51): the homeowner signature and release lines on the documents that had static ones. */
  _signEaseOn() {
    try { return !!(window.NBDFlags && typeof window.NBDFlags.enabled === 'function' && window.NBDFlags.enabled('docClauseSetV1')); }
    catch (_) { return false; }
  },

  /**
   * Paper copies (flag docClauseSetV1, default off; Jo's decision Q49): a printed contract-class document carries its
   * document id and a short digest in a footer line, so a paper-signed copy can be linked back to the original it
   * came from. The digest is the SHA-256 of the stored document (the one the signing paths record), which is why the
   * footer is added to the copy the viewer shows and prints, never to the stored original.
   */
  _paperFooterWanted(type) {
    try {
      if (!(window.NBDFlags && typeof window.NBDFlags.enabled === 'function' && window.NBDFlags.enabled('docClauseSetV1'))) return false;
      const C = window.NBDDocSendChecks;
      return !!(C && typeof C.isContractClass === 'function' && C.isContractClass(type));
    } catch (_) { return false; }
  },

  /** The footer line, added before </body>. docId is sanitised; sha is the full hex digest (12 characters print). */
  _withPaperFooter(html, docId, sha) {
    const id = String(docId || '').replace(/[^A-Za-z0-9_-]/g, '');
    const short = String(sha || '').replace(/[^a-f0-9]/g, '').slice(0, 12);
    if (!id || short.length !== 12) return html;
    // A style block, not a style attribute: this is the printed document's own sheet (the reskin ratchet counts attributes).
    const line = '<style>[data-nbd-paper-footer]{margin:18px 0 0;padding-top:6px;border-top:1px solid #DFE2E7;font:9px/1.3 Lato,Arial,sans-serif;color:#4C4C4D;text-align:center;}</style>'
      + '<div data-nbd-paper-footer="1">Document ID ' + id + ' &middot; Digest ' + short + '</div>';
    const s = String(html || '');
    const at = s.toLowerCase().lastIndexOf('</body>');
    return at === -1 ? s + line : s.slice(0, at) + line + s.slice(at);
  },

  /** For a stored, unsigned document being reopened: its html with the footer, or '' when the flag is off or the type does not carry one. */
  async paperFooterForStored(html, docId, type) {
    if (!this._paperFooterWanted(type)) return '';
    const sha = await this._sha256Hex(html);
    return sha ? this._withPaperFooter(html, docId, sha) : '';
  },

  /** SHA-256 hex of a string (the digest of the document as presented), or null when unavailable. */
  async _sha256Hex(text) {
    try {
      if (!window.crypto || !window.crypto.subtle || typeof TextEncoder === 'undefined') return null;
      const buf = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(text)));
      return Array.prototype.map.call(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
    } catch (_) { return null; }
  },

  /**
   * Inputs for ky-insurance-law.js cancelPacketHtml: the tenant's name and
   * mailing address (the address the law requires on the form — never the
   * letterhead address), the homeowner and property, the property state for
   * the home-solicitation law it names, and whether the KY insurance forms
   * ride along. The transaction date is the contract date, else now in the
   * tenant's timezone; whoever records the signature re-dates it to the
   * signing day (restampCancelPacket).
   */
  _cancelPacketOpts(data, cp, j) {
    const J = (typeof window !== 'undefined') && window.NBDJurisdiction;
    const d = data || {};
    const co = this._resolveCompany();
    const B = (typeof window !== 'undefined' && typeof window._brand === 'function') ? (() => { try { return window._brand() || {}; } catch (_) { return {}; } })() : {};
    // Clause set v1 (flag docClauseSetV1): the notice names the same legal party as the contract ("<entity> d/b/a <name>"),
    // from the brand's entityName / dbaName (NBD's own by default, a tenant's only if it set them; a tenant with no
    // entityName keeps its own legalName). Only the seller name token changes; the statutory wording does not.
    let sellerName = (B && B.legalName) || co.name || '';
    if (this._clauseV1On()) {
      try {
        const g = this._nbdGate();
        const pn = window.NBDClauseSet.partyFor(g.brand || {}, g.isNbd, { state: (j && j.state) || '', kind: 'cancelNotice' }).nameLine;
        if (pn) sellerName = pn;
      } catch (_) { /* keep the legalName */ }
    }
    return {
      transactionDate: d.contractDate || new Date(),
      timeZone: J ? J.resolveTimeZone(cp) : undefined,
      sellerName,
      sellerAddress: this._contractorPhysicalAddress(cp),
      email: co.email || '',
      fax: String((cp && cp.businessFax) || '').trim(),
      homeownerName: this._noTok(d.homeownerName || (d.customer && d.customer.name) || ''),
      propertyAddress: this._noTok(d.address || d.homeownerAddress || d.propertyAddress || ''),
      state: (j && j.state) || '',
      kyInsurance: !!(j && j.kyInsurance),
      // renderContract / renderProposal print the KRS 367.624(3) notices
      // before the signatures on a KY insurance job (_statutoryBlocks).
      kyNoticesInDocument: !!(j && j.kyInsurance)
    };
  },

  /**
   * A saved payment note without what it says about a card fee: the aside in parentheses when that is where the fee
   * is, else the whole sentence. A decimal point ("3.5%") does not end a sentence.
   */
  _withoutCardFee(text) {
    const fee = (s) => /\bcards?\b/i.test(s) && /\b(fees?|surcharges?)\b|\d\s*%|\bpercent\b/i.test(s);
    const s = String(text == null ? '' : text).replace(/\s*\([^()]*\)/g, (m) => (fee(m) ? '' : m));
    return (s.match(/(?:[^.!?]|[.!?](?!\s|$))+[.!?]*\s*/g) || []).filter((x) => !fee(x)).join('').trim();
  },

  /**
   * Statutory blocks for a contract-class document (contract, signable
   * proposal). `ftcStatement` + `cancelPacket` print on every one; the rest
   * is '' when the job is not a Kentucky insurance job.
   */
  _statutoryBlocks(data, cp) {
    const J = (typeof window !== 'undefined') && window.NBDJurisdiction;
    const j = this._jurisdiction(data);
    // The plain Payment clause prints on EVERY contract (Jo, 2026-09-27: no
    // AOB, no direction to pay, no co-payee instrument, any state).
    const out = { j, css: '', notices: '', forms: '', lien: '', partiesExtra: '',
      paymentClause: J ? J.PAYMENT_CLAUSE : '', ftcStatement: '', cancelPacket: '' };
    // 2026-10-04: EVERY contract-class document (any state, cash or
    // insurance) carries the FTC 429.1(a) statement beside the signatures and
    // the Notice of Right to Cancel with the two completed cancellation forms
    // after them — the packet the server PDF and the template library's
    // "Notice of Right to Cancel" print. Before, only the server-rendered PDF
    // attached the forms; a contract signed on the phone had none. On a
    // Kentucky insurance job the packet also carries the KRS 367.624(4)
    // forms, so `forms` below stays '' when the packet is present.
    if (J && typeof J.cancelPacketHtml === 'function') {
      out.ftcStatement = J.ftcStatementHtml() +
        '<div class="nbd-statutory nbd-cxl-receipt">By signing, the homeowner acknowledges receiving the attached ' +
        'Notice of Right to Cancel and two completed copies of the Notice of Cancellation form.</div>';
      out.cancelPacket = J.cancelPacketHtml(this._cancelPacketOpts(data, cp, j));
    }
    if (!J || !j || !j.kyInsurance) return out;
    const co = this._resolveCompany();
    const addr = this._contractorPhysicalAddress(cp);
    const fax = String((cp && cp.businessFax) || '').trim();
    out.css = J.STATUTORY_CSS;
    out.notices = J.kyNoticesHtml();
    out.lien = J.KY_LIEN_CLAUSE;
    // The signing date in the tenant's timezone (default America/New_York) —
    // "now" read there, never the UTC date or the rep's browser clock.
    out.forms = out.cancelPacket ? '' : J.kyCancellationFormsHtml({
      transactionDate: data.contractDate || new Date(),
      timeZone: J.resolveTimeZone(cp),
      physicalAddress: addr,
      email: co.email || '',
      fax: fax
    });
    out.partiesExtra =
      '<strong>Mailing Address:</strong> ' + (addr ? this._escHtml(addr) : '<em>(not set — add it in Company Profile)</em>') + '<br/>' +
      (fax ? '<strong>Fax:</strong> ' + this._escHtml(fax) + '<br/>' : '');
    return out;
  },

  /**
   * Feature flag docClauseSetV1 (default OFF, per person): print the clause set v1 (clause-set.js) on
   * the contract. Off, or the registry did not load: false, and the contract renders exactly as before.
   */
  _clauseV1Wanted() {
    return !!(typeof window !== 'undefined' && window.NBDFlags && typeof window.NBDFlags.enabled === 'function'
      && window.NBDFlags.enabled('docClauseSetV1'));
  },

  // On only when the registry AND its wording AND the cancel packet module are all there (review 2026-11-18,
  // items 1 and 5): a half-loaded set would drop legacy sections and print nothing in their place.
  _clauseV1On() {
    if (!this._clauseV1Wanted()) return false;
    const T = window.NBDClauseText;
    return !!(window.NBDClauseSet && typeof window.NBDClauseSet.renderV1 === 'function'
      && T && T.CLAUSES && Object.keys(T.CLAUSES).length
      && window.NBDJurisdiction && typeof window.NBDJurisdiction.cancelPacketHtml === 'function');
  },

  /** A user-supplied string with its "{{" separated (zero-width space): it cannot be read as an unfilled token or merged later. */
  // The estimate's lines with only the numbers the rep chose to show (doc-preflight.js, estimate-line-view.js), for the
  // proposal and the contract. A number that is off is not in the rows. `lastRow` = { label, html } for the price row.
  _pickedLinesTable(picked, lastRow) {
    const s = picked.show, amt = picked.amounts || !!lastRow, t = (v) => this._escHtml(this._noTok(v || ''));
    const cell = (on, v, bold) => (on ? `<td class="price-column">${bold ? `<strong>${t(v)}</strong>` : t(v)}</td>` : '');
    const rows = picked.rows.map((r) => {
      const sum = r.k !== 'line';
      return `<tr><td>${sum ? `<strong>${t(r.desc)}</strong>` : t(r.desc)}</td>${cell(s.qty, r.qty)}${cell(s.unit, r.rate)}${cell(amt, r.amount, sum)}</tr>`;
    }).join('');
    const span = 1 + (s.qty ? 1 : 0) + (s.unit ? 1 : 0);
    return `<table><thead><tr><th>Description</th>${s.qty ? '<th class="price-column">Qty</th>' : ''}${s.unit ? '<th class="price-column">Unit Price</th>' : ''}${amt ? '<th class="price-column">Amount</th>' : ''}</tr></thead><tbody>${rows}${
      lastRow ? `<tr class="total-row"><td colspan="${span}" class="price-column">${this._escHtml(lastRow.label)}</td><td class="price-column">${lastRow.html}</td></tr>` : ''}</tbody></table>`;
  },

  _noTok(v) { return String(v == null ? '' : v).split('{{').join('{\u200b{'); },

  /**
   * The contract's roof details: the valley, pipe boot and drip edge picks saved on the estimate (doc-preflight.js
   * passes them), in the words the quote prints (estimate-scope-standard.js). [] when nothing is picked.
   */
  _roofDetailRows(data) {
    const S = window.NBDEstimateScope;
    return (data && data.roofDetails && S && typeof S.roofDetailLines === 'function')
      ? S.roofDetailLines(data.roofDetails).map((l) => ({ label: l.label, text: l.text })) : [];
  },

  /** The line under them when a color is picked: it can still change, by written change order. '' otherwise. */
  _roofColorLine(data) {
    const S = window.NBDEstimateScope;
    return (data && data.roofDetails && S && typeof S.contractColorLine === 'function') ? S.contractColorLine(data.roofDetails) : '';
  },

  /** Clause text to HTML: escaped, with the packet's **bold** lead-ins. */
  _clauseHtml(text) {
    return this._escHtml(text).replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  },

  _clauseItemsHtml(items) {
    return (items || []).filter(function (i) { return !i.byRef; }).map((i) => i.paragraphs.map((p) =>
      // The id stays as the data-clause attribute (the evidence reads it); it is not printed to the customer.
      '<div class="nbd-clause" data-clause="' + i.id + '">' + this._clauseHtml(p) + '</div>').join('')).join('');
  },

  _clauseSectionHtml(title, inner) {
    return inner ? '<div class="section"><div class="section-title">' + this._escHtml(title) + '</div>' + inner + '</div>' : '';
  },

  /**
   * The clause set v1 for a contract, as HTML slots the template drops in. Which clauses print follows
   * the property state and payment source (clause-set.js renderV1; unknown = strict Kentucky insurance).
   * Statutory text stays the shipped module's: the Payment section and the KY lien sentence are the
   * blocks the contract already prints (stat), unchanged.
   */
  _clauseSetV1(data, merged, cp, stat) {
    const CS = window.NBDClauseSet;
    const g = this._nbdGate();
    const j = stat.j || {};
    const J = window.NBDJurisdiction;
    const lead = window._leadDoc || {};
    const jt = J && typeof J.normJobType === 'function' ? J.normJobType(merged.jobType || lead.jobType) : '';
    const state = j.state || '';
    const source = state ? (j.insurance ? 'insurance' : (jt === 'finance' ? 'financed' : 'cash')) : '';
    const party = CS.partyFor(g.brand || {}, g.isNbd, { state: state, kind: 'contract' });
    // Review 2026-11-18, item 1: a by-reference clause is recorded only when its block is in this document. The cancel
    // packet is how a v1 contract carries CANC-1; with no packet the contract is not built.
    if (!stat.cancelPacket) throw new Error('The cancellation notice did not load. Reload the page and try again.');
    const printed = {
      'PAY-2': String(merged.paymentSchedule == null ? '' : merged.paymentSchedule).trim() !== '',
      'WAR-4': this._jobWarrantyText(merged) !== '',
      'INS-1': !!stat.paymentClause, 'INS-3': !!stat.notices, 'INS-4': !!(stat.cancelPacket && j.kyInsurance),
      'LIEN-3': !!stat.lien, 'CANC-1': !!stat.cancelPacket
    };
    const r = CS.renderV1({
      state: state, paymentSource: source, party: party, printed: printed,
      terms: CS.paymentTermsFor(cp && cp.paymentTerms, g.isNbd),
      facts: { ownerNames: '{{homeownerName}}', propertyAddress: '{{address}}', date: '{{date}}', companyPhone: merged.contractorPhone || '' },
      hasWarranty: this._jobWarrantyText(merged) !== ''
    });
    const by = {};
    r.sections.forEach((s) => { by[s.title] = s; });
    const html = (t) => (by[t] ? this._clauseItemsHtml(by[t].items) : '');
    const sec = (t) => this._clauseSectionHtml(t, html(t));
    let liens = html("Mechanic's Liens");
    if (stat.lien) {
      // Kentucky insurance: the shipped lien sentence (LIEN-3) exactly as the contract printed it, then LIEN-4 and 5.
      liens = '<div class="nbd-clause-lead">' + this._escHtml(stat.lien) + '</div>' + liens;
    }
    return {
      refs: r.refs, missing: r.missing, party: party, set: r, variant: r.variant,
      css: '<style>.nbd-clause{margin:.05in 0;font-size:9px}.nbd-sig-caption,.sig-caption{font-size:9px;color:#444;margin:.02in 0 .15in}.sig-role{font-size:10px;font-weight:bold;margin:.1in 0 .02in}.nbd-clause-lead{margin:.1in 0;font-size:10px}</style>',
      // The marker lists every clause this document printed; the server reads it back for the signing evidence.
      partyHtml: '<!-- nbd:clause-set ' + CS.CLAUSE_SET_VERSION + ' ' + r.refs.join(',') + ' -->' + (r.party ? '<div class="section"><div class="section-title">Parties</div><div class="nbd-clause nbd-clause-lead" data-clause="PARTY-1">' +
        this._clauseHtml(r.party.paragraphs[0]) + '</div></div>' : ''),
      terms: '<div class="nbd-clauses">' + html('Terms of Payment') + '</div>',
      slotChange: sec('Warranty Terms') + sec('Change Orders and Hidden Conditions') + sec('Schedule, Access and Permits') + sec('Materials, Special Orders and Restocking'),
      slotInsAndLiens: sec('Insurance Jobs') + this._clauseSectionHtml("Mechanic's Liens", liens),
      slotDispute: sec('Subcontractors') + sec('Dispute Resolution and General Terms') + sec('E-Signature, Contact and Photos'),
      signers: (list) => list.map((s) => {
        const lbl = s && typeof s === 'object' ? (s.label || s.role) : s;
        if (lbl !== 'Contractor - NBD Home Solutions' && lbl !== this._contractorSignerLabel()) return s;
        return s && typeof s === 'object' ? Object.assign({}, s, { label: party.signerLabel }) : party.signerLabel;
      })
    };
  },

  /**
   * Logo src for the active tenant — their brand.logoUrl when set, otherwise
   * the NBD inline data URI / asset path (byte-identical for NBD). Phase B-2.
   */
  _logoSrc() {
    const c = this._resolveCompany();
    if (c.logoUrl) return c.logoUrl;
    // A non-NBD tenant with no logo of its own gets NO logo — never NBD's
    // (cross-tenant leak, M1). Gate on the brand, NOT on object identity:
    // _resolveCompany now BUILDS an object for NBD too, so the old
    // `c !== this.COMPANY` test would have been true for NBD and silently
    // dropped its logo.
    if (!this._nbdGate().isNbd) return '';
    return (typeof window !== 'undefined' && window.NBD_LOGO_DATA_URI)
      ? window.NBD_LOGO_DATA_URI
      // Navy-on-white (2026-09-30): nbd-logo.png is the SITE lockup, recoloured
      // white for dark headers (#1572) — on paper "NO BIG" vanishes. Same choice
      // portal.html made; the inline data URI is the navy print master already.
      : this._assetOrigin() + '/assets/images/nbd-logo-light-bg.png';
  },

  /**
   * rgba() string from a hex color with the alpha written exactly as it should
   * appear in CSS (e.g. '.04', '0'). Lets section-tint gradients track the
   * active tenant's accent instead of a hardcoded NBD orange (review L4).
   * For NBD's #bd5728 this returns 'rgba(189,87,40,<alpha>)' — byte-identical
   * to the literal it replaced. Handles 3- and 6-digit hex; unparseable input
   * falls back to NBD orange's channels.
   */
  _rgba(hex, alpha) {
    const s = String(hex || '');
    let m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(s);
    let r = 232, g = 114, b = 12;
    if (m) {
      r = parseInt(m[1], 16); g = parseInt(m[2], 16); b = parseInt(m[3], 16);
    } else if ((m = /^#?([a-f\d])([a-f\d])([a-f\d])$/i.exec(s))) {
      r = parseInt(m[1] + m[1], 16); g = parseInt(m[2] + m[2], 16); b = parseInt(m[3] + m[3], 16);
    }
    return 'rgba(' + r + ',' + g + ',' + b + ',' + alpha + ')';
  },

  /**
   * YYYY-MM-DD in the company's own time zone (Settings, NBDCompanyTimeZone), else the
   * device's. SWP-024 (Joe, 2026-12-20): a document's file name carries the day it was
   * made and, once the homeowner signs in person, the day they signed. A UTC date
   * (toISOString) named an evening ET contract for tomorrow.
   */
  _fileDay(d) {
    const when = (d && typeof d.getTime === 'function' && !isNaN(d.getTime())) ? d : new Date();
    let tz;
    try { tz = (window.NBDCompanyTimeZone && window.NBDCompanyTimeZone.current(window._companyProfile)) || undefined; } catch (_) { tz = undefined; }
    try { return when.toLocaleDateString('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }); }
    catch (_) { return when.toLocaleDateString('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit' }); }
  },

  /**
   * Doc-number / filename prefix for the active tenant (brand.docPrefix).
   * 'NBD' for NBD — byte-identical. Phase B-2.
   */
  _docPrefix() {
    try {
      const b = (typeof window !== 'undefined' && window._brand) ? window._brand() : null;
      if (b && b.docPrefix) return b.docPrefix;
      // A non-NBD tenant that didn't set a docPrefix gets a DERIVED prefix —
      // never 'NBD' on another company's doc numbers (M1), and never '' (an
      // empty prefix yielded orphan '-0001' doc numbers / '-Contract-….pdf'
      // filenames). Derivation MUST stay byte-identical to company-profile.js
      // _deriveCustPrefix / onboarding.js deriveSeal / functions/customer-id.js
      // deriveCustPrefix (same pattern as _custIdSalt), so a later
      // reserveCompanyPrefix stamps the SAME prefix — no doc renumbering.
      if (b && (b.notPlatform || (b.legalName && b.legalName !== this.COMPANY.name))) {
        const words = String(b.legalName || b.displayName || '').toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean);
        let seal = words.map(function (w) { return w[0]; }).join('').slice(0, 4);
        if (seal.length < 2 && words[0]) seal = words[0].slice(0, 3);
        if (!seal || seal === 'NBD') seal = 'CUS';
        return seal;
      }
    } catch (_) { /* ignore */ }
    // A company with no name of its own never gets NBD's prefix (Lincoln, 2026-12-26).
    try { const _b = (typeof window !== 'undefined' && window._brand) ? window._brand() : null; if (_b && _b.notPlatform) return 'CUS'; } catch (_) {}
    return 'NBD';
  },

  /**
   * NBD identity gate for the active tenant (Batch 3 de-branding). Resolves the
   * brand the same way _resolveCompany / window._brand() do. `isNbd` is true for
   * NBD AND any unconfigured tenant whose brand still resolves to the NBD
   * default — those must render byte-identical. Every signer-label helper below
   * funnels through this so the NBD branch is never rewritten.
   */
  _nbdGate() {
    let b = null;
    try { b = (typeof window !== 'undefined' && window._brand) ? window._brand() : null; }
    catch (_) { b = null; }
    // notPlatform: the marker #3576 (J-006) puts on another company's resolved brand; absent until it lands.
    const looksNbd = !b || (!b.legalName && !b.notPlatform) || b.legalName === 'No Big Deal Home Solutions';
    // Lincoln 2026-12-22 (J-053, same root cause as SWP-007): a signed-in company that never set its Legal / Company
    // Name looks like NBD by brand, so it printed NBD's signer ("Jonathan Deal, Managing Member, No Big Deal Solutions
    // LLC"). Once the account is known, only the NBD platform account counts as NBD; before sign-in nothing changes.
    return { isNbd: looksNbd && !this._knownNonNbdAccount(), brand: b };
  },

  /** A signed-in account (a user or a companyId claim) that is not the NBD platform account. False when unknown. */
  _knownNonNbdAccount() {
    try {
      if (typeof window === 'undefined' || typeof window._isNbdPlatformTenant !== 'function') return false;
      const claims = window._userClaims || null;
      const cur = (window.auth && window.auth.currentUser) || window._user || null;
      const known = !!(cur && cur.uid) || !!(claims && claims.companyId);
      return known && !window._isNbdPlatformTenant();
    } catch (_) { return false; }
  },

  /**
   * The company's own signer line from Settings > Company Profile > Legal name & d/b/a (J-053):
   * "<signer>, <title>, <legal name>". NBD's blanks are its own (NBD_REP_SIGNER exactly); '' when
   * another company has not set all three, or the clause registry did not load (callers keep their
   * fallback). Never a d/b/a: the legal entity signs.
   */
  _companySignerLine(gate) {
    try {
      const CS = (typeof window !== 'undefined') && window.NBDClauseSet;
      if (!CS || typeof CS.signerLineFor !== 'function') return '';
      const g = gate || this._nbdGate();
      return CS.signerLineFor(g.brand || {}, g.isNbd) || '';
    } catch (_) { return ''; }
  },

  /**
   * Tenant-aware company signer label. NBD → its named signer,
   * NBD_REP_SIGNER (Joe 2026-12-19: Jonathan Deal signs as Managing Member of
   * the LLC, never "Owner"). A non-NBD tenant → "Authorized <seal>
   * Representative", falling back to legalName when the seal is unset ('' guarded).
   */
  _repSignerLabel() {
    const g = this._nbdGate();
    const line = this._companySignerLine(g);
    if (line) return line;
    if (g.isNbd) return this.NBD_REP_SIGNER;
    const who = (g.brand && (g.brand.seal || g.brand.legalName)) || '';
    return 'Authorized ' + who + ' Representative';
  },

  /**
   * Tenant-aware "Contractor - <X>" signer label for the contract execution
   * block. NBD → 'Contractor - ' + NBD_REP_SIGNER (Joe 2026-12-19). A non-NBD
   * tenant → their legalName.
   */
  _contractorSignerLabel() {
    const g = this._nbdGate();
    const line = this._companySignerLine(g);
    if (line) return 'Contractor - ' + line;
    if (g.isNbd) return 'Contractor - ' + this.NBD_REP_SIGNER;
    return 'Contractor - ' + ((g.brand && g.brand.legalName) || '');
  },

  /**
   * De-brand an NBD-default signer label for a non-NBD tenant. Single chokepoint:
   * renderSignatureBlock runs EVERY signer label through here — hardcoded arrays,
   * the contract fallback, AND the DOCUMENT_TYPES.defaultSigners labels that
   * doc-preflight.js seeds into data.signers (and labels emitted by the sibling
   * templates file), neither of which this generator can edit. NBD (and any
   * NBD-brand tenant) gets the label back byte-identical via the early return;
   * only a non-NBD tenant sees the known NBD-branded labels swapped for their
   * identity.
   */
  _deBrandSignerLabel(label) {
    const s = String(label == null ? '' : label);
    const g = this._nbdGate();
    // NBD keeps every label but its own rep line, which names the signer.
    if (g.isNbd) {
      if (s === 'Authorized NBD Representative') return this.NBD_REP_SIGNER;
      if (s === 'Contractor - NBD Home Solutions') return this._contractorSignerLabel();
      return s;
    }
    if (s === 'Authorized NBD Representative') return this._repSignerLabel();
    if (s === 'Contractor - NBD Home Solutions') return this._contractorSignerLabel();
    // Inspection-doc signer labels that embed the literal 'NBD' as the company
    // (DOCUMENT_TYPES.inspectionHomeowner config + the two inspection templates'
    // hardcoded renderSignatureBlock calls). All funnel through this chokepoint,
    // so a non-NBD tenant's inspection paper carries THEIR name, not 'NBD'.
    const who = (g.brand && (g.brand.seal || g.brand.legalName)) || '';
    if (s === 'NBD Inspector') return (who + ' Inspector').trim();
    if (s === 'Certified NBD Inspector') return ('Certified ' + who + ' Inspector').replace(/\s+/g, ' ').trim();
    if (s === 'Certified NBD Damage Assessor') return ('Certified ' + who + ' Damage Assessor').replace(/\s+/g, ' ').trim();
    return s;
  },

  /**
   * Tenant-aware company segment for a document <title>. NBD keeps the exact
   * legacy 'NBD Home Solutions' literal (byte-identical — note this differs from
   * _resolveCompany().name 'No Big Deal Home Solutions', so DON'T use that for
   * NBD). A non-NBD tenant gets their escaped company name. The <title> is the
   * browser tab title, the print-page header, and the default Save-as-PDF
   * filename, so a bare 'NBD Home Solutions' there leaks onto a stranger's doc.
   */
  _docTitleCompany() {
    return this._nbdGate().isNbd ? 'NBD Home Solutions' : this._escHtml(this._resolveCompany().name || '');
  },

  // (MANUFACTURER_COVERAGE — a tier-guessed "Standard / Enhanced / Premium"
  // manufacturer level — was removed 2026-10-06: the manufacturer line now
  // names what the job actually bought, NBDTenantRules.warrantyLines.)

  /**
   * Registry of available document types
   */
  DOCUMENT_TYPES: {
    // Default signer set for contract-class docs. Homeowner is always
    // required; NBD rep prechecked-required but can be unchecked per-
    // gen via the modal's Signers section (PR #511 design). Per
    // [[signature-integration-v1]] PR 2 = roll this set out to the 8
    // other templates that the locked design lists as opt-in.
    proposal:              { name: 'Proposal / Estimate',             template: 'renderProposal',
                             defaultSigners: [
                               { role: 'homeowner', label: 'Homeowner',                       required: true },
                               { role: 'rep',       label: 'Authorized NBD Representative',   required: true },
                             ] },
    contract:              { name: 'Roofing Contract',                template: 'renderContract',
                             defaultSigners: [
                               { role: 'homeowner', label: 'Homeowner',                       required: true },
                               { role: 'rep',       label: 'Authorized NBD Representative',   required: true },
                             ] },
    inspectionHomeowner:   { name: 'Roof Condition Report (Homeowner)', template: 'renderInspectionHomeowner',
                             defaultSigners: [
                               { role: 'homeowner', label: 'Homeowner',                       required: true },
                               { role: 'rep',       label: 'Authorized NBD Representative',   required: true },
                             ] },
    inspectionInsurance:   { name: 'Roof Condition Report (Insurance)',  template: 'renderInspectionInsurance' },
    // 20 document types with dedicated render functions in
    // document-generator-templates.js. Each produces a fully branded,
    // professional document specific to its purpose. Falls back to
    // renderGenericDoc if the template file isn't loaded yet.
    invoice:               { name: 'Invoice',                         template: 'renderInvoice' },
    customer_report:       { name: 'Customer Report',                 template: 'renderCustomerReport' },
    warranty_certificate:  { name: 'Warranty Certificate',            template: 'renderWarrantyCertificate' },
    certificate_of_completion: { name: 'Certificate of Completion',   template: 'renderCertificateOfCompletion',
                             defaultSigners: [
                               { role: 'homeowner', label: 'Homeowner',                       required: true },
                               { role: 'rep',       label: 'Authorized NBD Representative',   required: true },
                             ] },
    // 'permit' (Permit Application) was unregistered 2026-11-17: no renderer
    // ever existed, so it printed the generic key-and-value page. Old saved
    // docs of that type still open through LEGACY_DOCUMENT_TYPES below.
    supplement_request:    { name: 'Supplement Request',              template: 'renderSupplementRequest' },
    scope_of_work:         { name: 'Scope of Work',                   template: 'renderScopeOfWork',
                             defaultSigners: [
                               { role: 'homeowner', label: 'Homeowner',                       required: true },
                               { role: 'rep',       label: 'Authorized NBD Representative',   required: true },
                             ] },
    change_order:          { name: 'Change Order',                    template: 'renderChangeOrder',
                             defaultSigners: [
                               { role: 'homeowner', label: 'Homeowner',                       required: true },
                               { role: 'rep',       label: 'Authorized NBD Representative',   required: true },
                             ] },
    work_authorization:    { name: 'Work Authorization',              template: 'renderWorkAuthorization',
                             defaultSigners: [
                               { role: 'homeowner', label: 'Homeowner',                       required: true },
                               { role: 'rep',       label: 'Authorized NBD Representative',   required: true },
                             ] },
    payment_agreement:     { name: 'Payment Agreement',               template: 'renderPaymentAgreement',
                             defaultSigners: [
                               { role: 'homeowner', label: 'Homeowner',                       required: true },
                               { role: 'rep',       label: 'Authorized NBD Representative',   required: true },
                             ] },
    material_delivery:     { name: 'Material Delivery Receipt',       template: 'renderMaterialDelivery' },
    thank_you:             { name: 'Thank You Letter',                template: 'renderThankYou' },
    company_intro:         { name: 'Company Introduction',            template: 'renderCompanyIntro' },
    financing_options:     { name: 'Financing Options',               template: 'renderFinancingOptions' },
    storm_checklist:       { name: 'Storm Damage Checklist',          template: 'renderStormChecklist' },
    claim_guide:           { name: 'Insurance Claim Guide',           template: 'renderClaimGuide' },
    referral_card:         { name: 'Referral Card',                   template: 'renderReferralCard' },
    before_after_report:   { name: 'Before & After Report',           template: 'renderBeforeAfterReport' },
    door_hanger:           { name: 'Door Hanger',                     template: 'renderDoorHanger' },
    neighborhood_mailer:   { name: 'Neighborhood Mailer',             template: 'renderNeighborhoodMailer' },
    testimonial_sheet:     { name: 'Testimonial Sheet',               template: 'renderTestimonialSheet' }
  },

  // Types that are no longer offered in the picker (not in DOCUMENT_TYPES) but
  // may still sit in a customer's saved documents. getHTML() and
  // renderGenericDoc() read this so an old doc of the type opens instead of
  // returning null.
  LEGACY_DOCUMENT_TYPES: {
    permit: { name: 'Permit Application', template: 'renderGenericDoc' }
  },

  // 2026-09-15 (Paperwork Filing) — auto-derives a lead's *FiledAt gate field
  // (crm-stages.js's REQUIRED_FIELDS_BY_TYPE) the moment its document is
  // signed, so a rep who already e-signed a contract/AOB/COC never has to
  // separately tick a "filed" checkbox for the same fact. Read by
  // onPersistFinalized below. Permit has no entry here — no in-app signer to
  // hook, filed via the manual "Mark Permit Filed" action instead
  // (paperwork-write.js). warrantyCertFiledAt isn't here either —
  // warranty-cert.js's own _persistWarrantyToLead stamps it directly,
  // alongside the `warranty:{...}` object it already writes.
  FILED_FIELD_BY_DOC_TYPE: {
    contract:                  'contractFiledAt',
    certificate_of_completion: 'cocFiledAt',
  },

  // Signers added by flag docClauseSetV1 (Jo's decision Q51, 2026-11-18) to documents that printed static lines or none.
  // Flag off, defaultSignersFor() answers exactly DOCUMENT_TYPES[type].defaultSigners, so nothing changes.
  // The homeowner labels name what the signature is for; the wording each one sits under is in the template
  // (DRAFTER WORDING: attorney to confirm).
  FLAG_ON_SIGNERS: {
    supplement_request:   [ { role: 'homeowner', label: 'Homeowner authorization', required: true },
                            { role: 'rep',       label: 'Authorized NBD Representative', required: true } ],
    inspectionInsurance:  [ { role: 'homeowner', label: 'Homeowner release', required: true } ],
    warranty_certificate: [ { role: 'homeowner', label: 'Homeowner', required: true },
                            { role: 'rep',       label: 'Authorized NBD Representative', required: true } ],
    before_after_report:  [ { role: 'homeowner', label: 'Homeowner', required: true } ],
  },

  /** The signers the pre-flight seeds for a document type. */
  defaultSignersFor(type) {
    const entry = (this.DOCUMENT_TYPES && this.DOCUMENT_TYPES[type]) || {};
    try {
      if (window.NBDFlags && typeof window.NBDFlags.enabled === 'function' && window.NBDFlags.enabled('docClauseSetV1')
          && this.FLAG_ON_SIGNERS[type] && !Array.isArray(entry.defaultSigners)) {
        return this.FLAG_ON_SIGNERS[type];
      }
    } catch (_) { /* flag unreadable: today's signers */ }
    return Array.isArray(entry.defaultSigners) ? entry.defaultSigners : [];
  },

  // ============================================================================
  // SECTION 2: CORE ENGINE METHODS
  // ============================================================================

  /**
   * Generate document and open in new window with print button
   * @param {string} type - Document type (proposal, contract, inspectionHomeowner, inspectionInsurance)
   * @param {object} data - Merge field data
   */
  async generate(type, data = {}) {
    // ── HYDRATION GATE (2026-09-06) ────────────────────────────────────────
    // Every brand/prefix read below — window._legal(), window._brand(),
    // this._docPrefix(), and the '-WC' certificate prefix in
    // document-generator-templates.js:278 — is a SYNCHRONOUS function of the
    // company-profile brand doc, which company-profile.js:276 seeds with the
    // NBD DEFAULTS at parse time. Rendering before _loadCompanyProfile()
    // resolves therefore stamps the platform's identity onto another tenant's
    // document.
    //
    // The sync derivations themselves are NOT the bug and must not change:
    // docgen-brand.test.js pins five of them (NBD→NBD, OAK→OAK, unreserved→ORC,
    // degenerate→CUS, NBD-collision→CUS) and docgen-render.test.js pins the
    // matching cert numbers. They are faithful to the brand they are handed —
    // what was wrong was the brand. So gate ONCE here, at the async entry
    // point, instead of making the whole template layer async.
    //
    // Never blocks the rep: a hydration failure falls through and renders with
    // whatever brand is available, exactly as before.
    try {
      if (window._companyProfileLoaded !== true && typeof window._loadCompanyProfile === 'function') {
        await window._loadCompanyProfile();
      }
    } catch (_) { /* render with what we have rather than blocking the rep */ }

    // Pass the document type through data so renderGenericDoc can
    // use it for the title (the generic template handles 20+ types).
    data._documentType = type;

    // Attach the merged shop-wide profile so every render function reads
    // editable legal text / financing / marketing from one place. Lead-
    // level overrides on `data` still win — render functions should look
    // up `data.foo ?? data.companyProfile.foo`.
    // Prefer window._legal() so the neutralized/party-substituted legal fields
    // (state-neutral jurisdiction, tenant legalName in place of literal "NBD")
    // flow into every render function via data.companyProfile. window._legal()
    // returns the profile byte-identical for NBD, so NBD output is unchanged.
    const _profileSrc = (window._legal ? window._legal() : window._companyProfile);
    data.companyProfile = (_profileSrc && typeof _profileSrc === 'object')
      ? _profileSrc
      : (window.NBD_COMPANY_PROFILE_DEFAULTS || {});

    // Phase 3 (flag docAtticAckV1, default OFF): a re-roof contract is not generated for signing until the attic form is
    // signed (the server is the gate); the warranty certificate reads the signed result for its WAR-2 attic line.
    const _unpicked = await this._pickGate(type, data);
    if (_unpicked) { if (typeof showToast === 'function') showToast(_unpicked, 'error'); return; }
    if (!(await this._atticGate(type, data))) return;
    if (type === 'warranty_certificate') await this._atticWarrantyLine(data);

    // ─── Retired: Assignment of Benefits AND Direction to Pay (2026-09-27) ───
    // An AOB is void in Kentucky (KRS 304.20-105); Jo retired it and every
    // co-payee / direction-to-pay instrument in both states. A stale caller
    // (an old bookmark, a cached chip) gets the reason instead of a document.
    const _say = (m) => { if (typeof showToast === 'function') showToast(m, 'error'); else console.error(m); };
    if (type === 'assignment_of_benefits' || type === 'direction_to_pay') {
      const _Jr = window.NBDJurisdiction;
      _say((_Jr && _Jr.MSG.aobRetired) || 'The Assignment of Benefits has been retired. Contracts carry a plain payment clause.');
      return;
    }

    // ─── Kentucky SB 153 gates (2026-09-27) ───
    // A Kentucky insurance contract must print the contractor's mailing +
    // physical address (KRS 367.624(1), (4)); without one on the Company
    // Profile it is refused here as well as in pre-flight, since some
    // surfaces call generate() directly.
    const _J = window.NBDJurisdiction;
    const _jur = this._jurisdiction(data);
    if (_J && _jur) {
      data.jurisdiction = _jur;
      if ((type === 'contract' || type === 'proposal') && _jur.kyInsurance && !data._isBlankPreview
          && !this._contractorPhysicalAddress(data.companyProfile)) {
        _say(_J.MSG.addressRequired);
        return;
      }
      // Every contract now carries the FTC Notice of Cancellation, which
      // names the seller's address (2026-10-04). Outside a Kentucky insurance
      // job (refused above) a missing address leaves that blank for the
      // homeowner to fill — warn, don't block.
      if ((type === 'contract' || type === 'proposal') && !data._isBlankPreview
          && !this._contractorPhysicalAddress(data.companyProfile) && typeof showToast === 'function') {
        showToast('Add your mailing address in Settings → Company Profile ("Mailing Address (one line)") so the 3-day cancellation forms print it.', 'warning');
      }
    }
    // Fail-closed send check, fields first (flag docEvidenceFoundation; no-op while it is off).
    if (!this._docSendGate(type, data, '')) return;

    // ─── QA fix: reconcile single-total docs against their rendered lines ───
    // The invoice + proposal fill-forms collect ONE rep-entered total
    // (totalAmount / totalPrice, both required) but no line items, while the
    // renderers default to hardcoded placeholder line items. Result: the
    // server invoice path summed empty lines → $0; the client invoice/proposal
    // paths rendered fixed placeholder figures that contradict the real total.
    // Synthesize one summary line from the entered total so EVERY render path
    // (_buildServerPayload, renderInvoice, renderProposal) reflects the real
    // figure. Only when the caller supplied no explicit line items — an
    // estimate→doc flow that passes real lines is respected untouched.
    if ((type === 'invoice' || type === 'proposal') &&
        (!Array.isArray(data.lineItems) || data.lineItems.length === 0)) {
      const _rawTotal = (type === 'invoice') ? data.totalAmount : data.totalPrice;
      const _amt = Number(String(_rawTotal == null ? '' : _rawTotal).replace(/[^0-9.\-]/g, '')) || 0;
      if (_amt > 0) {
        const _desc = data.projectDescription || data.projectType ||
          (type === 'invoice' ? 'Roofing Services — Complete Project' : 'Complete Roofing Project');
        // Carry every field name the three consumers read (rate / unitPrice /
        // lineTotal / total) so no path falls back to a placeholder.
        data.lineItems = [{ description: _desc, qty: 1, unit: 'JOB',
          rate: _amt, unitPrice: _amt, lineTotal: _amt, total: _amt }];
      }
    }

    // ─── Storm History Report: fetch live NOAA data before rendering ───
    // The one document type whose content isn't derivable from the lead
    // record alone — it needs the free 5-year NWS Local Storm Reports feed
    // the public /storm-report tool already uses (same relative /api/
    // storm-report endpoint, same origin as this page, no auth, no
    // secrets). Best-effort: a bad address or a down IEM proxy renders the
    // graceful "unavailable" branch in renderStormHistoryReport rather than
    // blocking the rep.
    if (type === 'storm_history_report') {
      try { await this._attachStormHistory(data); }
      catch (e) { console.warn('[NBDDocGen] storm history fetch failed:', e && e.message); }
    }

    // ─── D-5: try server-side Puppeteer render first ───
    // Supported types: contract / invoice / change_order. Receipt is
    // a future call site (no client surface yet). Falls through to
    // the legacy renderer on any error so reps are never blocked.
    const SERVER_TYPE_MAP = {
      contract:     'contract',
      invoice:      'invoice',
      change_order: 'changeOrder',
      receipt:      'receipt',
    };
    // Server-render bypass when signers are configured. The Puppeteer
    // templates don't know about signers yet, so server-rendered docs
    // would skip the interactive canvas blocks entirely. Force client
    // render so renderSignatureBlock can emit them and
    // _injectSignatureAssets can wire the widget.
    const hasSigners = !data.signLater && Array.isArray(data.signers) && data.signers.length > 0;   // signLater: nothing to sign yet
    // A blank form to fill by hand: the server templates have no line to write
    // an amount on, so it prints from the page (see getHTML).
    if (SERVER_TYPE_MAP[type] && !hasSigners && !data._handFill) {
      try {
        const ok = await this._tryServerRender(SERVER_TYPE_MAP[type], type, data);
        if (ok) return;
      } catch (e) {
        console.warn('[NBDDocGen] server render failed, falling back:', e && e.message || e);
      }
    }

    let html;
    try { html = this.getHTML(type, data); }
    catch (e) {
      // A paper that refuses to print says why (claim wording on a priced line).
      if (!e || !e.nbdStop) throw e;
      if (typeof showToast === 'function') showToast(e.message, 'error'); else console.error(e.message);
      return;
    }
    if (html && hasSigners) {
      html = this._injectSignatureAssets(html);
    }
    if (!html) {
      if(typeof showToast==='function') showToast('Document type not found','error'); else console.error('Document type not found:', type);
      return;
    }
    // Fail-closed send check on the rendered text: a [Bracket] or {{token}} left in the document.
    if (!this._docSendGate(type, data, html)) return;
    // The estimate check (J-104, estimate-check.js): a proposal is a priced estimate the homeowner signs. It warns only.
    if (type === 'proposal' && !data._isBlankPreview && !data._handFill && (window.NBDEstimateCheck || window.ScriptLoader)) {
      if (!window.NBDEstimateCheck && window.ScriptLoader) try { await window.ScriptLoader.load('/pro/js/estimate-check.js?v=1'); } catch (e) {}   // said below
      if (!window.NBDEstimateCheck) { if (typeof showToast === 'function') showToast('This estimate was not checked. Read it through before it goes out.', 'warning'); }
      else if (!(await window.NBDEstimateCheck.clear({ paper: 'proposal', html, lines: [], pledge: this._jobWarrantyText(data) === null }))) return;
    }
    // Blank-preview watermark. Set by _blankifyDocData() on
    // customer.html when the rep uses the "Preview blank template"
    // escape hatch (either from the doc-template ⓘ icon or the
    // Can't-Generate prereq modal). Stamped here, in one place, so
    // every template type picks it up without per-template work.
    if (data && data._isBlankPreview && /<\/body>/i.test(html)) {
      const wm = '<div data-nbd-watermark="blank-preview" style="position:fixed;top:14px;left:50%;transform:translateX(-50%);background:#fef9c3;color:#92400e;border:1px solid #f59e0b;border-radius:8px;padding:6px 14px;font:700 11px/1 Barlow,sans-serif;letter-spacing:.12em;text-transform:uppercase;z-index:9999;box-shadow:0 2px 8px rgba(0,0,0,.15);pointer-events:none;white-space:nowrap;">&#9888;&#65039; Blank Preview &middot; Not for Delivery</div>';
      html = html.replace(/<\/body>/i, wm + '</body>');
    }
    const typeName = this.DOCUMENT_TYPES[type]?.name || type;
    // Digest of the document exactly as presented (the HTML uploaded below as the unsigned
    // original). Sent with the in-person signing so the server can record it beside its own
    // digest of the signed copy; flag docEvidenceFoundation only.
    const _evidenceOn = this._docEvidenceOn();
    const _presentedSha = _evidenceOn ? await this._sha256Hex(html) : null;
    // Paper copy footer (flag docClauseSetV1, contract class): the document's id is minted now, so the printed copy can
    // carry it; the row is saved under that id below. _viewHtml is what the viewer shows and prints; the stored original
    // (and so every digest) stays exactly `html`. Flag off: _viewHtml === html and the row is created by addDoc as before.
    let _paperRef = null;
    let _viewHtml = html;
    {
      const _lid = data.leadId || (data.customer && data.customer.id) || window._customerId || null;
      if (_lid && !data._isBlankPreview && window.db && window.collection && window.doc && window.setDoc && this._paperFooterWanted(type)) {
        try {
          const ref = window.doc(window.collection(window.db, 'leads', _lid, 'documents'));
          const sha = await this._sha256Hex(html);
          const withFooter = (ref && ref.id && sha) ? this._withPaperFooter(html, ref.id, sha) : html;
          if (withFooter !== html) { _paperRef = ref; _viewHtml = withFooter; }
        } catch (_) { _paperRef = null; _viewHtml = html; }
      }
    }
    // Route through the Universal Document Viewer so the user
    // can Save / Email / Print / PDF / Close without being dumped
    // into a blank popup with no way to persist the doc.
    if (window.NBDDocViewer && typeof window.NBDDocViewer.open === 'function') {
      const customerName = (data.customer && (data.customer.name || data.customer.firstName)) || '';
      const slug = (customerName || typeName).replace(/[^A-Za-z0-9]+/g, '-').substring(0, 40);

      // Persist on generate — not on Save. The previous flow only ran
      // the persist callback when the user explicitly tapped "Save"
      // inside the doc viewer; closing the viewer (or downloading a
      // PDF) without saving meant nothing was recorded. Now we kick
      // off the persistence in the background as soon as generate()
      // is called and use the doc id later in the onSave hook for
      // any post-processing. The HTML body is also uploaded to
      // Storage so the customer page can re-open the rendered
      // document later — previously only PDF + memory existed.
      const _leadIdEarly = data.leadId || (data.customer && data.customer.id) || window._customerId || null;
      // Tenant-resolved. _docPrefix() reads the brand doc, which answers 'NBD'
      // for every tenant until company-profile hydration completes — and this
      // filename is PERSISTED to leads/{id}/documents (:489) and rendered by
      // customer-documents.js, so a wrong brand sticks. _docPrefix() itself
      // stays synchronous for the template layer; only the filename moves.
      const _fnBase = slug + '-' + this._fileDay(new Date()) + '.pdf';
      const _filename = window._tenantFileName ? await window._tenantFileName(_fnBase) : _fnBase;
      // Hoisted so onPersistFinalized (called after the user signs in
      // the viewer) can re-upload to the same Storage path and update
      // the same Firestore doc with a signedAt stamp.
      let _htmlPath = null;
      let _docMetaRef = null;
      let _persistPromise = null;
      const _once = this._signOnce();
      // A blank preview (the doc-template ⓘ icon, or the Can't-Generate
      // modal's "Preview blank template" escape hatch) must never persist:
      // it's a look-before-you-generate, not a real document. Without this
      // gate every preview click silently uploaded the rendered HTML to
      // Storage and wrote a 'draft' row under leads/{id}/documents — a rep
      // spot-checking a template layout was leaving real, unwanted document
      // records behind every time.
      if (_leadIdEarly && window.db && window.addDoc && window.collection && !data._isBlankPreview) {
        _persistPromise = (async () => {
          // Upload the rendered HTML to Storage so we can re-open it
          // from the documents tab later. Best-effort — if Storage
          // isn't wired on this page we still record metadata.
          //
          // Deliberately NO getDownloadURL here. That call stamps a
          // firebaseStorageDownloadTokens value on the object and returns a
          // URL that bypasses Storage rules, never expires and cannot be
          // revoked — for a document carrying the homeowner's name, address,
          // price and signature. The old code persisted that URL as
          // `htmlUrl`, so it also leaked into every export and backup of the
          // lead. Re-opening now goes through the authed getDocumentHtml
          // callable (functions/document-view.js), which reads the object
          // over the admin SDK after checking the caller owns the lead.
          try {
            if (window.storage && window.ref && window.uploadBytes && window._user?.uid) {
              const docId = 'd-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
              _htmlPath = `documents/${window._user.uid}/${_leadIdEarly}/${docId}.html`;
              const sRef = window.ref(window.storage, _htmlPath);
              const blob = new Blob([html], { type: 'text/html' });
              await window.uploadBytes(sRef, blob, { contentType: 'text/html' });
            }
          } catch (e) {
            console.warn('Document HTML upload failed:', e && e.message);
          }
          try {
            const _docRow =
              {
                type: type,
                typeName: typeName,
                customerName: customerName || null,
                filename: _filename,
                htmlPath: _htmlPath,
                // Lifecycle: draft -> sent (createSignRequest) -> signed
                // (submitSignature, or onPersistFinalized for in-person
                // signing below). customer-documents.js's normalize() falls
                // back to inferring signed/generated for pre-existing rows
                // that predate this field, so no backfill is needed.
                status: 'draft',
                createdAt: window.serverTimestamp ? window.serverTimestamp() : new Date(),
                createdBy: window.auth?.currentUser?.email || window._user?.email || 'unknown',
                userId: window.auth?.currentUser?.uid || window._user?.uid || null,
                signers: Array.isArray(data.signers)
                  ? data.signers.map(s => ({ role: s.role, label: s.label, required: !!s.required }))
                  : null,
                // The estimate an attic form was generated for (flag docAtticAckV1; attic types only, so every other row is unchanged).
                ...((type === 'attic_acknowledgment' || type === 'attic_not_inspected') && typeof data.estimateId === 'string' && data.estimateId ? { estimateId: data.estimateId } : {}),
                // A deposit the rep typed on this contract: the draft deposit
                // invoice made when it is signed asks for the same (deposit-draft.js).
                ...((type === 'contract' && data.depositPlan && data.depositPlan.override && data.depositPlan.override.amountCents != null)
                  ? { typedDeposit: { amountCents: data.depositPlan.override.amountCents, totalCents: data.depositPlan.totalCents } } : {}),
                // What a change order says it costs, read off the page itself (flag estimateRecord): Catch up and
                // "What was approved" can then put a signed one on the job.
                ...(type === 'change_order' && window.NBDChangeOrderPaper ? { changeOrder: window.NBDChangeOrderPaper.figuresOf(html) } : {}),
                // The last day this proposal prints; its signing link ends then (remote-signing.js).
                ...(type === 'proposal' && /^\d{4}-\d{2}-\d{2}$/.test(String(data.validThrough || '')) ? { validThrough: data.validThrough } : {}),
                // The estimate this was made from, on the papers signed on its price (doc-preflight.js; functions/signed-work.js).
                ...(this.SIGNED_ON_PRICE.includes(type) && data.madeFrom && data.madeFrom.estimateId ? { madeFrom: { estimateId: data.madeFrom.estimateId, key: data.madeFrom.key || '' } } : {}),
                snapshot: {
                  total: (data.estimate && data.estimate.grandTotal) || data.total || null,
                  address: (data.customer && data.customer.address) || null
                }
              };
            // Flag on + contract class: created under the id the printed footer carries. Otherwise addDoc, as always.
            if (_paperRef) { await window.setDoc(_paperRef, _docRow); _docMetaRef = _paperRef; }
            else { _docMetaRef = await window.addDoc(window.collection(window.db, 'leads', _leadIdEarly, 'documents'), _docRow); }
          } catch (e) {
            console.warn('Document metadata persist failed:', e && e.message);
          }
          // The write has landed (or definitively failed) — repaint the
          // documents surfaces from the store rather than leaving the page
          // showing a stale list until the next full load.
          if (_docMetaRef && window.NBDCustomerDocs) {
            try { await window.NBDCustomerDocs.refresh(); }
            catch (e) { console.warn('Documents refresh failed:', e && e.message); }
          }
          // 2026-10-08: a new Notice of Right to Cancel for this customer is
          // the fix for "Cancel forms need a new date" — clear the flag.
          if (type === 'right_to_cancel' && _docMetaRef && window.doc && window.updateDoc) {
            try {
              await window.updateDoc(window.doc(window.db, 'leads', _leadIdEarly), { cancelPacketStale: false });
              [window._currentLead, window._leadDoc].forEach((o) => { if (o && (!o.id || o.id === _leadIdEarly)) o.cancelPacketStale = false; });
              if (window.NBDCancelWindow && typeof window.NBDCancelWindow.render === 'function') window.NBDCancelWindow.render();
            } catch (e) { console.warn('Cancel-forms flag clear failed:', e && e.message); }
          }
        })();
      }
      // Flag docClauseSetV1 (Q51): a document only the company signs (a lien waiver) is never sent to the homeowner for
      // signature: "Send for signature" is not offered, the rep signs it in the viewer. The server refuses it too.
      const _repOnly = this._signEaseOn() && Array.isArray(data.signers) && data.signers.length > 0
        && data.signers.every((s) => s && s.role === 'rep');
      // Flag docClauseSetV1 (Q62): the homeowner ticks "I agree to sign electronically" before drawing. null = not asked.
      const _consent = (!_repOnly && !data._isBlankPreview) ? this._inPersonConsentFor(type, data.signers) : null;
      // The tick bar lives in paper-cert.js, loaded now (on demand, never on a page's boot path). _consentState is the live
      // { agreed } the bar updates; with the module missing it stays "not agreed" and nothing is saved as signed.
      let _consentState = null;
      if (_consent && !window.NBDPaperCert && window.ScriptLoader && typeof window.ScriptLoader.load === 'function') {
        try { await window.ScriptLoader.load('js/paper-cert.js?v=1'); } catch (_) { /* fail closed below */ }
      }
      // PR3b: load this lead's saved signatures (if any) so the viewer
      // can hand them to the widget for one-tap "Use saved" reuse. Only
      // fetched when the doc actually has signers — zero cost otherwise.
      const _savedSigs = hasSigners ? await this._fetchSavedSignatures(_leadIdEarly) : null;
      window.NBDDocViewer.open({
        html: _viewHtml,
        title: typeName + (customerName ? ' — ' + customerName : ''),
        filename: _filename,
        savedSigs: _savedSigs,
        emailSubject: (window.ClaimCore && !data._isBlankPreview) ? window.ClaimCore.paperSubject(type, { claimNumber: data.claimNumber, address: data.address || (data.customer && data.customer.address), jobType: data.jobType }) : '',
        ...(_consent ? { consent: _consent } : {}),
        // Signatures PR4: remote signing. Only for signable docs tied to a
        // lead. Awaits the doc's persist (so it has a real docId/htmlPath),
        // then mints + emails a doc_sign_tokens link via createSignRequest.
        onSendForSignature: (hasSigners && _leadIdEarly && !_repOnly) ? (async (signerEmail, sendOpts) => {
          if (_persistPromise) { try { await _persistPromise; } catch (_) {} }
          const docId = _docMetaRef && _docMetaRef.id;
          if (!docId) throw new Error('Document is still saving — try again in a moment.');
          return this._requestSignature(_leadIdEarly, docId, data.customer && data.customer.name, signerEmail, sendOpts);
        }) : null,
        signerEmailDefault: (data.customer && data.customer.email) || '',
        signerPhoneDefault: (data.customer && data.customer.phone) || '',
        signerNameDefault: (data.customer && data.customer.name) || '',
        docLabel: typeName,
        docType: type,
        leadId: _leadIdEarly,
        onSave: async () => {
          // Persistence already kicked off in the background via
          // _persistPromise above \u2014 wait for it (no-op if already
          // settled) so the success toast reflects the real state.
          if (_persistPromise) { try { await _persistPromise; } catch (_) {} }
          // Honest state: _persistPromise swallows the metadata addDoc failure
          // (only console.warn), leaving _docMetaRef null. If persistence was
          // ATTEMPTED for a real lead (_persistPromise set) but the doc never
          // landed (_docMetaRef null), it is NOT attached to the customer's
          // Documents tab \u2014 say so instead of a false success. The rendered doc
          // is still open in the viewer to Print / Download PDF.
          const attemptedPersist = !!_persistPromise;
          const attachedToLead = !!_docMetaRef;
          if (typeof showToast === 'function') {
            if (attemptedPersist && !attachedToLead) {
              showToast('\u26a0 Document generated but NOT saved to the customer \u2014 Print or Download PDF to keep a copy, then try again', 'error');
            } else if (!attachedToLead) {
              // No customer was known (Grok QA 2026-12-20): the green "generated"
              // toast read as saved. Nothing was filed, so say that.
              showToast('\u26a0 Not saved to a customer: open this document from the customer, or Print or Download PDF to keep a copy', 'error');
            } else if (type === 'invoice') {
              // The Invoice document is paper filed under Documents. Billing,
              // Total Owed and the pay link live on invoice records, made from
              // the customer's Invoices & Payments panel (+ New invoice).
              showToast('\u2713 Invoice saved to the customer\u2019s documents. To bill it, use + New invoice in Invoices & Payments', 'success');
            } else {
              showToast('\u2713 Document generated \u2014 use Print or Download PDF to save a copy', 'success');
            }
          }
          // Tell the viewer whether anything was filed on the customer, so it
          // doesn't add "Document saved" for a document that was never attached
          // (no lead picked, or the write failed) - CRM audit 2026-11-06, VW-F51.
          return attachedToLead && !_once.refused ? true : { notSaved: true };
        },
        // Called by NBDDocViewer after the user finalizes signatures
        // inside the iframe. Re-uploads the signed HTML to the same
        // Storage path so reopening the doc shows the embedded sigs,
        // and stamps signedAt + signedSigners on the Firestore doc.
        onPersistFinalized: async (signedHtml, signedSigners) => {
          // In-person consent (flag docClauseSetV1, Q62): a document that asked for the tick is not saved as signed without it.
          if (_consent && !(_consentState && _consentState.agreed === true)) {
            if (typeof showToast === 'function') showToast('Not saved as signed: the homeowner must tick "I agree to sign electronically" first.', 'error');
            return;
          }
          if (_persistPromise) { try { await _persistPromise; } catch (_) {} }
          await _once.run(signedSigners, (signers) => this._fileSignedCopy({
            leadId: _leadIdEarly, docRef: _docMetaRef, htmlPath: _htmlPath, type, slug,
            consent: _consent, presentedSha: _presentedSha, evidenceOn: _evidenceOn,
          }, signedHtml, signers));
        }
      });
      // In-person consent bar (flag docClauseSetV1, Q62), mounted over the viewer that just opened.
      if (_consent) {
        _consentState = (window.NBDPaperCert && typeof window.NBDPaperCert.mountConsent === 'function')
          ? window.NBDPaperCert.mountConsent(document, document.getElementById('nbdv-iframe'), _consent)
          : { agreed: false };
      }
      return;
    }
    // Fallback: legacy popup if the doc viewer isn't loaded
    const win = window.open('', '_blank');
    if (!win) {
      if(typeof showToast==='function') showToast('Popup blocked — please allow popups for this site and try again.','error');
      else alert('Please allow popups for this site to generate documents.');
      return;
    }
    // Inject action bar before closing </body>
    const actionBar = `
      <div class="doc-action-bar">
        <div class="doc-bar-left">
          <button class="doc-bar-btn doc-bar-close" data-dg-action="closeWindow">&#x2190; Close</button>
          <span class="doc-bar-title">${typeName}</span>
        </div>
        <div class="doc-bar-right">
          <button class="doc-bar-btn doc-bar-print" data-dg-action="print">Print / Save PDF</button>
        </div>
      </div>`;
    const injected = html.replace('</body>', actionBar + '</body>');
    win.document.write(injected);
    win.document.close();
  },

  /**
   * The viewer options that let a SAVED, unsigned document be signed or sent after it is opened again from the customer
   * (customer-documents.js viewGeneratedDoc). Until 2026-12-26 a reopened document showed live signature pads and nothing
   * behind Save: both people signed, and the signatures were gone. Same save, consent and send as a new document's.
   * row: a customer-documents.js row. outdated: the server says its quote was corrected after it was made. Resolves null when the document has no open pad or cannot be saved from here (the
   * caller then shows it with its pads closed), { refused: words } when it must not be signed (_signGate; pads closed too),
   * else { opts, opened() } where opened() runs once the viewer is up.
   */
  async storedDocHooks(leadId, row, html, outdated) {
    const uid = window.auth?.currentUser?.uid || window._user?.uid || null;
    if (!leadId || !uid || !row || !row.id || row.legacy || !row.htmlPath || !window.db || !window.doc || !window.updateDoc) return null;
    const signers = (String(html || '').match(/<div\b[^>]*\bdata-nbd-sig="[^"]*"[^>]*>/gi) || [])
      .filter((t) => !/\bdata-nbd-sig-finalized="1"/i.test(t))
      .map((t) => ({ role: (/\bdata-nbd-sig="([^"]*)"/i.exec(t) || [])[1] || 'signer' }));
    if (!signers.length) return null;
    const type = row.docType || '';
    const refused = await this._signGate(type, leadId, row.date);
    if (refused) return { refused };
    const typeName = row.typeName || (this.DOCUMENT_TYPES[type] || {}).name || 'Document';
    if (outdated) return { held: 'The quote\u2019s price or address was corrected after this paper was made. Make it again, then have them sign the new one.', opts: { leadId, docLabel: typeName, docType: type } };
    const lead = [window._currentLead, window._leadDoc].find((o) => o && (!o.id || o.id === leadId)) || {};
    const name = [lead.firstName, lead.lastName].filter(Boolean).join(' ') || lead.name || '';
    // Over $25,000 with the address, tax or terms still open, a paper made earlier is read here, not signed
    // (functions/signed-work.js heldReason, which refuses its link the same way).
    const R = window.NBDDepositRule;
    const est = this.SIGNED_ON_PRICE.includes(type)
      && [].concat(window._customerEstimates || [], window._estimates || []).find((e) => e && e.id === ((row.madeFrom || {}).estimateId || lead.primaryEstimateId));
    if (R && est && est.signatureStatus !== 'signed') {
      const plan = R.fromEstimate(est, { lead });
      const held = plan.signHold
        || ((est.depositPlan || {}).rule === 'address-hold' ? 'This estimate was saved without payment terms. Open it and save it again first.' : '');
      if (held) return { held, opts: { leadId, docLabel: typeName, docType: type } };
    }
    const consent = this._inPersonConsentFor(type, signers);
    let consentState = null;
    if (consent && !window.NBDPaperCert && window.ScriptLoader && typeof window.ScriptLoader.load === 'function') {
      try { await window.ScriptLoader.load('js/paper-cert.js?v=1'); } catch (_) { /* fail closed below */ }
    }
    const evidenceOn = this._docEvidenceOn();
    const presentedSha = evidenceOn ? await this._sha256Hex(html) : null;
    // storage.rules: a person writes only in their own folder. A teammate's document gets its signed copy in this
    // person's folder, and the row is pointed at it (firestore.rules documentHtmlPathOk).
    const own = String(row.htmlPath).split('/')[1] === uid;
    const htmlPath = own ? row.htmlPath
      : `documents/${uid}/${leadId}/d-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.html`;
    const docRef = window.doc(window.db, 'leads', leadId, 'documents', row.id);
    const once = this._signOnce();
    const repOnly = this._signEaseOn() && signers.every((s) => s.role === 'rep');
    return {
      opts: {
        leadId,
        docLabel: typeName,
        docType: type,
        savedSigs: await this._fetchSavedSignatures(leadId),
        ...(consent ? { consent } : {}),
        signerEmailDefault: lead.email || '',
        signerPhoneDefault: lead.phone || '',
        signerNameDefault: name,
        onSendForSignature: repOnly ? null : (signerEmail, sendOpts) => this._requestSignature(leadId, row.id, name, signerEmail, sendOpts),
        onPersistFinalized: (signedHtml, signedSigners) => {
          if (consent && !(consentState && consentState.agreed === true)) {
            if (typeof showToast === 'function') showToast('Not saved as signed: the homeowner must tick "I agree to sign electronically" first.', 'error');
            return null;
          }
          return once.run(signedSigners, (drawn) => this._fileSignedCopy({
            leadId, docRef, htmlPath, type, consent, presentedSha, evidenceOn, moved: !own, mustStore: true,
            slug: (name || typeName).replace(/[^A-Za-z0-9]+/g, '-').substring(0, 40),
          }, signedHtml, drawn));
        },
        // The viewer asks the pad for the signed copy first, so the save above is already under way.
        onSave: async () => {
          await once.filing;
          return once.filed ? true : { notSaved: true };
        },
      },
      opened: () => {
        if (!consent) return;
        consentState = (window.NBDPaperCert && typeof window.NBDPaperCert.mountConsent === 'function')
          ? window.NBDPaperCert.mountConsent(document, document.getElementById('nbdv-iframe'), consent)
          : { agreed: false };
      },
    };
  },

  /**
   * One signed copy per open document. Save, Print and Download each ask the pad for it, and the pad hands each signature
   * over only the first time. The second time used to file it again over the locked copy: that failed, and the failure told
   * the rep the Notice of Cancellation had the wrong date (2026-12-26). A save that failed is tried again with the
   * signatures already drawn.
   */
  _signOnce() {
    let drawn = [];
    let busy = false;
    const once = {
      filed: false, filing: null, refused: false,
      run(signers, file) {
        const fresh = signers || [];
        if (busy || once.filed) {
          if (fresh.length && typeof showToast === 'function') showToast('This document is already saved and locked. The last signature was not added.', 'error');
          return once.filing;
        }
        drawn = drawn.concat(fresh);
        busy = true;
        once.filing = file(drawn).then((ok) => { busy = false; once.filed = ok === true; once.refused = ok === false; return ok; }, (e) => { busy = false; throw e; });
        return once.filing;
      },
    };
    return once;
  },

  /** Ask the server for a signing link (createSignRequest). sendOpts.sendEmail === false: a link with no email. */
  async _requestSignature(leadId, docId, signerName, signerEmail, sendOpts) {
    if (!window._functions || !window._httpsCallable) {
      const mod = await import('/assets/vendor/firebase/10.12.2/firebase-functions.js');
      window._functions = window._functions || mod.getFunctions();
      window._httpsCallable = window._httpsCallable || mod.httpsCallable;
    }
    const payload = { leadId, docId, signerEmail, signerName: signerName || '' };
    // Flag docSignPanelV1: the panel asks for a link with no email. Only then does the call carry sendEmail.
    if (sendOpts && sendOpts.sendEmail === false) payload.sendEmail = false;
    if (sendOpts && sendOpts.validThrough) payload.validThrough = sendOpts.validThrough;   // the last day the rep picked (send-term.js)
    const fn = window._httpsCallable(window._functions, 'createSignRequest');
    const res = window.NBDSendTerm ? await window.NBDSendTerm.sending(fn, payload) : await fn(payload);
    return res && res.data;
  },

  /** The papers a homeowner signs on the quote's price or terms (functions/signed-work.js PRICED_DOC_TYPES). */
  SIGNED_ON_PRICE: ['contract', 'proposal', 'payment_agreement', 'work_authorization'],

  /**
   * Right before a signature made here is saved over the paper: the words against it, or ''. The server reads the quote as it
   * is now (held, or corrected after this paper was made), however long the paper has been open. No answer, no signature.
   */
  async _signingCheck(ctx) {
    if (!this.SIGNED_ON_PRICE.includes(ctx.type) || !ctx.leadId || (!ctx.docRef && !ctx.htmlPath)) return '';
    const retry = 'Could not check the quote. Check your signal, keep this document open and tap Save to Customer again.';
    if (!ctx.docRef || !ctx.docRef.id) return retry;
    let timer = null;
    try {
      const fn = await this._callable('getDocumentHtml');
      const res = await Promise.race([fn({ leadId: ctx.leadId, docId: ctx.docRef.id, signing: true }),
        new Promise((_, no) => { timer = setTimeout(() => no(new Error('timed out')), 20000); })]);
      const said = res && res.data && res.data.refuse;
      return typeof said === 'string' ? said : retry;
    } catch (e) {
      console.warn('Signing check failed:', e && e.message);
      return retry;
    } finally { clearTimeout(timer); }
  },

  async _callable(name) {
    if (!window._functions || !window._httpsCallable) {
      const mod = await import('/assets/vendor/firebase/10.12.2/firebase-functions.js');
      window._functions = window._functions || mod.getFunctions();
      window._httpsCallable = window._httpsCallable || mod.httpsCallable;
    }
    return window._httpsCallable(window._functions, name);
  },

  /**
   * File the signed copy of a document on its customer: the HTML over the draft in Storage, the row stamped signed, the
   * cancel-by date, the card move and the signing record. One path for a document just generated (generate()) and for a
   * saved one reopened later (storedDocHooks). Resolves true when the row now reads signed.
   * ctx: { leadId, docRef, htmlPath, type, slug, consent, presentedSha, evidenceOn, moved, mustStore }
   *   moved      htmlPath is a new path (the first copy is in a teammate's folder): the row is pointed at it
   *   mustStore  the row is stamped signed only when the signed copy really was stored
   */
  async _fileSignedCopy(ctx, signedHtml, signedSigners) {
    const { leadId: _leadIdEarly, docRef: _docMetaRef, htmlPath: _htmlPath, type, slug, consent: _consent,
      presentedSha: _presentedSha, evidenceOn: _evidenceOn } = ctx;
    let _signedSaved = false;
    const _no = await this._signingCheck(ctx);
    if (_no) {
      if (typeof showToast === 'function') showToast('Signature not saved. ' + _no, 'error');
      return false;
    }
    // The Notice of Right to Cancel is dated the day the homeowner
    // signs (the viewer re-dates it on finalize; this is the belt for
    // any other caller), and that packet's "last day to cancel" is
    // recorded as cancelBy on the document AND the lead — the customer
    // page shows it and stage moves that start work warn inside it.
    // 2026-10-08 (review R4 D9): the re-date is tried twice, cancelBy
    // is ALWAYS counted from this signing (never read back from a
    // packet that kept the generation date), and a packet that could
    // not be re-dated — or a signed copy that could not be stored —
    // flags the document and the lead (cancelPacketStale) so the rep
    // sees "Cancel forms need a new date" on the customer page. The
    // signature itself is never blocked.
    const _Jc = window.NBDJurisdiction;
    const _signedAt = new Date();
    const _hadPacket = !!(_Jc && typeof _Jc.hasCancelPacket === 'function' && _Jc.hasCancelPacket(signedHtml));
    let _cxl = null;
    if (_hadPacket && typeof _Jc.signingCancelBy === 'function') {
      const _orig = signedHtml;
      for (let _try = 1; _try <= 2; _try++) {
        try {
          const _next = _Jc.restampCancelPacket(_orig, _signedAt);
          _cxl = _Jc.signingCancelBy(_next, _signedAt);
          if (!_cxl.stale) { signedHtml = _next; break; }
        } catch (e) {
          console.warn('Cancel packet re-date failed (attempt ' + _try + ' of 2):', e && e.message);
          _cxl = null;
        }
      }
      if (!_cxl || _cxl.stale) _cxl = Object.assign(_Jc.signingCancelBy(_orig, _signedAt), { stale: true });
    } else if (_hadPacket) {
      // An older cached ky-insurance-law.js without signingCancelBy.
      try { signedHtml = _Jc.restampCancelPacket(signedHtml, _signedAt); } catch (_) {}
      const _pc = typeof _Jc.packetCancelBy === 'function' ? _Jc.packetCancelBy(signedHtml) : '';
      if (_pc) _cxl = { cancelBy: _pc, signedOn: '', stale: false };
    }
    const _cancelBy = _cxl ? _cxl.cancelBy : '';
    let _recordStored = false;
    for (let _try = 1; _try <= 2 && !_recordStored; _try++) {
      try {
        if (_htmlPath && window.storage && window.ref && window.uploadBytes) {
          const sRef = window.ref(window.storage, _htmlPath);
          const blob = new Blob([signedHtml], { type: 'text/html' });
          // signed:'true' locks the object: storage.rules refuses any
          // later client overwrite or delete of a signed record (2026-09-29).
          await window.uploadBytes(sRef, blob, { contentType: 'text/html', customMetadata: { signed: 'true' } });
          _recordStored = true;
        } else {
          break;
        }
      } catch (e) {
        console.warn('Signed HTML upload failed (attempt ' + _try + ' of 2):', e && e.message);
      }
    }
    if (ctx.mustStore && !_recordStored) {
      if (typeof showToast === 'function') showToast('Signature not saved. Check your signal, keep this document open and tap Save to Customer again.', 'error');
      return false;
    }
    // The stored copy still carries the contract's generation date.
    if (_cxl && _htmlPath && !_recordStored) _cxl.stale = true;
    const _stalePatch = (_cxl && _cxl.stale) ? { cancelPacketStale: true, cancelPacketSignedOn: _cxl.signedOn || '' } : {};
    if (_cxl && _cxl.stale && typeof showToast === 'function') {
      showToast('⚠ Signed — but the Notice of Cancellation could not be re-dated to today. Give the homeowner a new one (Documents → Right to Cancel).', 'error');
    }
    // SWP-024 (Joe, 2026-12-20): the signed copy is named for the day the homeowner signed.
    let _signedFilename = null;
    try {
      const _sb = slug + '-' + this._fileDay(_signedAt) + '.pdf';
      _signedFilename = window._tenantFileName ? await window._tenantFileName(_sb) : _sb;
    } catch (_) { _signedFilename = null; }
    try {
      if (_docMetaRef && window.updateDoc) {
        await window.updateDoc(_docMetaRef, {
          status: 'signed',
          ...(ctx.moved ? { htmlPath: _htmlPath } : {}),
          ...(_signedFilename ? { filename: _signedFilename } : {}),
          signedAt: window.serverTimestamp ? window.serverTimestamp() : new Date(),
          // Keep the doc metadata lean: strip the PNG dataURLs (they
          // live in the signed HTML in Storage and in the per-role
          // signatures store written below — no need to duplicate
          // tens of KB of base64 onto every documents/{id} doc).
          signedSigners: Array.isArray(signedSigners)
            ? signedSigners.map(s => ({ role: s.role, label: s.label || null, signedAt: s.signedAt || null }))
            : null,
          ...(_cancelBy ? Object.assign({ cancelBy: _cancelBy }, _stalePatch) : {}),
        });
        _signedSaved = true;
      }
    } catch (e) {
      console.warn('Signed metadata update failed:', e && e.message);
    }
    try {
      if (_cancelBy && _leadIdEarly && window.db && window.doc && window.updateDoc) {
        const _leadPatch = Object.assign({ cancelBy: _cancelBy },
          (_cxl && _cxl.stale) ? Object.assign({ cancelPacketStaleSource: 'in_person' }, _stalePatch) : { cancelPacketStale: false });
        await window.updateDoc(window.doc(window.db, 'leads', _leadIdEarly), _leadPatch);
        [window._currentLead, window._leadDoc].forEach((o) => { if (o && (!o.id || o.id === _leadIdEarly)) Object.assign(o, _leadPatch); });
        if (window.NBDCancelWindow && typeof window.NBDCancelWindow.render === 'function') window.NBDCancelWindow.render();
      }
    } catch (e) {
      console.warn('Lead cancelBy stamp failed:', e && e.message);
    }
    // 2026-09-15 (Paperwork Filing) — auto-derive the lead-level *FiledAt
    // gate field (crm-stages.js's REQUIRED_FIELDS_BY_TYPE) from this real
    // signing event, so a rep who just e-signed a contract/AOB/COC never
    // has to separately tick a manual "filed" checkbox for the same fact.
    // Best-effort, its own try/catch — a failure here must not make the
    // signature persistence above look like it failed.
    try {
      const filedField = this.FILED_FIELD_BY_DOC_TYPE[type];
      if (filedField && _leadIdEarly && window.db && window.doc && window.updateDoc) {
        await window.updateDoc(window.doc(window.db, 'leads', _leadIdEarly), {
          [filedField]: new Date().toISOString(),
        });
      }
    } catch (e) {
      console.warn('Lead filed-stamp failed:', e && e.message);
    }
    // 2026-10-03 — an in-person signature MOVES THE CARD. Remote, e-sign
    // and deal-room signings reach the job spine on the server; this
    // one was saved only from the browser, so the card stayed put and
    // no deposit invoice was drafted. recordInPersonSignature re-reads
    // the saved contract (it trusts only the ids), then records
    // contract_signed — idempotent per document. The contract is
    // already saved above: a failure here never blocks signing, it only
    // logs and tells the rep to move the card by hand.
    if (type === 'contract' && _signedSaved && _docMetaRef && _leadIdEarly) {
      await this._recordInPersonSignature(_leadIdEarly, _docMetaRef.id, _consent ? { presentedSha256: _presentedSha, consentTick: true } : { presentedSha256: _presentedSha });
    } else if ((_evidenceOn || _consent) && _signedSaved && _docMetaRef && _leadIdEarly) {
      // Any other signed document (flag docEvidenceFoundation): the server records the
      // signing evidence only; it never moves the card for a non-contract.
      await this._recordInPersonSignature(_leadIdEarly, _docMetaRef.id, _consent ? { presentedSha256: _presentedSha, evidenceOnly: true, consentTick: true } : { presentedSha256: _presentedSha, evidenceOnly: true });
    }
    // Repaint so the row picks up its '✓ Signed' state immediately.
    if (window.NBDCustomerDocs) {
      try { await window.NBDCustomerDocs.refresh(); }
      catch (e) { console.warn('Documents refresh failed:', e && e.message); }
    }

    // PR3a — saved-signature reuse store. Persist each captured
    // signature to leads/{leadId}/signatures/{role} keyed by role so
    // a future doc for the same lead can offer "Use saved" (PR3b)
    // instead of re-drawing. Best-effort; merge so re-signing
    // refreshes the stored image. PNGs are small (white-bg canvas)
    // and well under Firestore's 1MB doc ceiling.
    try {
      if (_leadIdEarly && window.db && window.setDoc && window.doc
          && Array.isArray(signedSigners)) {
        const _sigUid = window.auth?.currentUser?.uid || window._user?.uid || null;
        for (const s of signedSigners) {
          if (!s || !s.role || !s.png) continue;
          await window.setDoc(
            window.doc(window.db, 'leads', _leadIdEarly, 'signatures', String(s.role)),
            {
              role: s.role,
              label: s.label || null,
              png: s.png,
              userId: _sigUid,
              updatedAt: window.serverTimestamp ? window.serverTimestamp() : new Date(),
            },
            { merge: true }
          );
        }
      }
    } catch (e) {
      console.warn('Signature reuse-store save failed:', e && e.message);
    }
    return _signedSaved;
  },

  /**
   * Tell the server an in-person contract signature was saved, so the job
   * spine moves the card to Contract Signed (and drafts the deposit invoice).
   * Never throws and never blocks the signing UX: the contract is already
   * saved when this runs. Resolves to the callable's result, or null.
   */
  async _recordInPersonSignature(leadId, docId, extra) {
    const opts = extra || {};
    try {
      if (!window._functions || !window._httpsCallable) {
        const mod = await import('/assets/vendor/firebase/10.12.2/firebase-functions.js');
        window._functions = window._functions || mod.getFunctions();
        window._httpsCallable = window._httpsCallable || mod.httpsCallable;
      }
      const fn = window._httpsCallable(window._functions, 'recordInPersonSignature');
      const payload = opts.presentedSha256 ? { leadId, docId, presentedSha256: opts.presentedSha256 } : { leadId, docId };
      // In-person consent (flag docClauseSetV1, Q62): the homeowner ticked "I agree to sign electronically" in the viewer.
      if (opts.consentTick === true) payload.consentTick = true;
      const res = await fn(payload);
      const out = (res && res.data) || null;
      if (out && out.moved && typeof showToast === 'function') showToast('✓ Contract signed — card moved to Contract Signed', 'success');
      return out;
    } catch (e) {
      console.warn('recordInPersonSignature failed:', e && e.message);
      // A two-option quote (two-option-gate.js), or one corrected since: the paper has the wrong price or none, so moving the card by hand is not the fix.
      if (e && e.details && (e.details.twoOptions || e.details.outdated)) { if (typeof showToast === 'function') showToast(e.message + ' The card did not move.', 'error'); return null; }
      if (!opts.evidenceOnly && typeof showToast === 'function') showToast('Contract saved — but the card did not move. Move it to Contract Signed by hand.', 'warning');
      return null;
    }
  },

  /**
   * D-5: Server-side render via the renderPdf callable.
   * @param {string} template - Server-side template key (e.g. 'contract')
   * @param {string} type     - Original NBDDocGen type (used for filename)
   * @param {object} data     - Merge data, mapped to template payload
   */
  async _tryServerRender(template, type, data) {
    if (!window._functions || !window._httpsCallable) {
      const mod = await import('/assets/vendor/firebase/10.12.2/firebase-functions.js');
      window._functions = mod.getFunctions();
      window._httpsCallable = mod.httpsCallable;
    }
    const payload = this._buildServerPayload(template, data);
    if (!payload) return false;

    if (typeof showToast === 'function') showToast('Rendering ' + (this.DOCUMENT_TYPES[type]?.name || type) + '…', 'info');

    const customerName = (payload.preparedFor && payload.preparedFor.name) || 'NBD-Doc';
    const slug = customerName.replace(/[^A-Za-z0-9]+/g, '-').substring(0, 40);
    // render-pdf.js takes this verbatim — tenant-resolved, never a wrong brand.
    const _srvBase = (this.DOCUMENT_TYPES[type]?.name || type).replace(/\s+/g, '-')
      + '-' + slug + '-' + this._fileDay(new Date()) + '.pdf';
    const filename = window._tenantFileName ? await window._tenantFileName(_srvBase) : _srvBase;

    const fn = window._httpsCallable(window._functions, 'renderPdf');
    const r = await fn({ template, payload, filename });
    const respData = r && r.data;
    if (!respData || !respData.ok || !respData.url) throw new Error('Render returned no URL');

    if (window.NBDDocViewer && typeof window.NBDDocViewer.open === 'function') {
      // NEW-D1: also hand the viewer the CLIENT-rendered HTML. The viewer's
      // preview is srcdoc-only by design (docviewer rule, PR #594) — a
      // url-only open() falls into its last-resort branch that sets a
      // cross-origin Firebase-Storage PDF as iframe.src, which Chrome/Brave
      // block ("This page has been blocked by Chrome"). With html supplied,
      // the preview renders same-origin and the server PDF stays attached as
      // pdfUrl for the high-fidelity Download action. Every SERVER_TYPE_MAP
      // type has a client template (generate()'s fallback path relies on it);
      // if getHTML ever returns null we degrade to the old url-only open.
      let previewHtml = null;
      try { previewHtml = this.getHTML(type, data) || null; } catch (e) { /* fall back to url-only */ }
      window.NBDDocViewer.open({
        html: previewHtml || undefined,
        url: respData.url,
        title: (this.DOCUMENT_TYPES[type]?.name || type) + (customerName ? ' — ' + customerName : ''),
        filename: respData.filename || filename,
      });
    } else {
      window.open(respData.url, '_blank', 'noopener');
    }
    const ms = respData.timing && respData.timing.totalMs;
    if (typeof showToast === 'function') {
      showToast(ms ? '✓ Document rendered in ' + ms + 'ms' : '✓ Document rendered', 'success');
    }
    return true;
  },

  /**
   * Resolve lat/lng for the lead — already on the record (`data.lat`/
   * `data.lng`, stamped when the lead was geocoded on save or on the map)
   * or, failing that, a free Nominatim geocode of the address — then fetch
   * the free NOAA/NWS 5-year storm history from the SAME relative endpoint
   * the public /storm-report page uses (functions/storm-report.js). Same
   * origin as this page, so no CORS/CSP wiring is needed regardless of
   * which tenant domain is serving /pro.
   *
   * Never throws: attaches `data.stormReport` on success or
   * `data._stormReportError` (a short reason, shown to the rep) on
   * failure, so a bad address never blocks doc generation — it just
   * renders the "unavailable" branch of the template.
   */
  async _attachStormHistory(data) {
    let lat = Number(data.lat);
    let lng = Number(data.lng != null ? data.lng : data.lon);
    if (!isFinite(lat) || !isFinite(lng)) {
      const addr = String(data.address || data.homeownerAddress || '').trim();
      if (!addr) { data._stormReportError = 'no address on file'; return; }
      try {
        const gRes = await fetch(
          'https://nominatim.openstreetmap.org/search?q=' + encodeURIComponent(addr) + '&format=json&limit=1',
          { signal: AbortSignal.timeout(5000) }
        );
        const rows = await gRes.json();
        if (!Array.isArray(rows) || !rows.length) { data._stormReportError = 'address could not be located'; return; }
        lat = parseFloat(rows[0].lat);
        lng = parseFloat(rows[0].lon);
      } catch (e) {
        data._stormReportError = 'geocoding failed';
        return;
      }
    }
    if (!isFinite(lat) || !isFinite(lng)) { data._stormReportError = 'invalid coordinates'; return; }
    try {
      // 60s, not the usual 15-20s CRM fetch budget: a cache miss on
      // functions/storm-report.js chains FIVE sequential yearly IEM
      // requests server-side (each with its own 20s ceiling) before the
      // result is cached — verified live against the emulator, cold-cache
      // response took 38s. A cached lookup (the common case after the
      // first report for an address/area) returns in well under a second.
      const res = await fetch('/api/storm-report?lat=' + lat + '&lon=' + lng, { signal: AbortSignal.timeout(60000) });
      if (!res.ok) { data._stormReportError = 'storm data service unavailable'; return; }
      const j = await res.json();
      if (j && j.empty) { data._stormReportError = 'storm data service unavailable'; return; }
      data.stormReport = j;
    } catch (e) {
      data._stormReportError = 'storm data request failed';
    }
  },

  /**
   * Deterministic document number helper. Was Date.now()-based, which
   * made every re-render of the same doc produce a fresh number — bad
   * for paperwork that's expected to keep the same INV/CT/CO/RCT
   * reference across regenerations. Seeded on stable lead context so
   * the same lead + same doc date always yields the same number.
   *
   * Falls through to Date.now()-based output only when no seed parts
   * are usable (very early renders before a lead is bound).
   */
  _seededDocNumber(prefix, seedParts, len) {
    const n = Math.max(4, Math.min(10, len || 6));
    const s = (seedParts || []).filter(Boolean).map(String).join('|');
    if (!s) return prefix + '-' + Date.now().toString().slice(-n);
    // FNV-1a 32-bit — small, deterministic, no deps. Collisions are
    // fine here; this is a display reference, not an idempotency key.
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return prefix + '-' + h.toString().padStart(n, '0').slice(-n);
  },

  /** One document line in cents: its saved total, else qty × rate. */
  _lineTotalCents(i) {
    const own = [i.lineTotal, i.total, i.amount].find(v => v != null && v !== '' && isFinite(Number(v)));
    if (own !== undefined) return Math.round(Number(own) * 100);
    return Math.round((i.qty || i.quantity || 1) * (i.rate || i.unitPrice || 0) * 100);
  },

  /**
   * D-5: Map NBDDocGen legacy data to the new template payload shape.
   * Centralizes the conversion so the templates stay the only place
   * that knows the doc structure.
   */
  _buildServerPayload(template, data) {
    const customer = data.customer || {};
    const fullName = customer.name
      || ((customer.firstName || '') + ' ' + (customer.lastName || '')).trim()
      || data.homeownerName
      || 'Homeowner';
    const address = customer.address || data.address || '';
    const lead = (window._leads || []).find(l =>
      (l.address && address && l.address.trim() === String(address).trim()) ||
      (l.id && (l.id === customer.id || l.id === data.leadId))
    );

    const preparedFor = {
      name: fullName,
      address,
      customerId: (lead && lead.customerId) || customer.customerId || null,
      projectLine: data.projectLine || null,
    };
    // preparedBy identity is tenant-aware; NBD keeps the exact literals
    // (byte-identical), a tenant gets its own name/role/phone/email, never
    // NBD's (review M1). _resolveCompany returns the NBD base for NBD.
    const _pbCo = this._resolveCompany();
    const _pbNbd = _pbCo.name === 'No Big Deal Home Solutions';
    const preparedBy = {
      name:  (window._user && window._user.displayName) || (_pbNbd ? 'Joe Deal' : _pbCo.name),
      role:  _pbNbd ? 'Project Owner · No Big Deal Home Solutions' : ('Project Owner · ' + _pbCo.name),
      phone: _pbNbd ? '(859) 420-7382' : (_pbCo.phone || ''),
      email: _pbNbd ? 'info@nobigdealwithjoedeal.com' : (_pbCo.email || ''),
    };
    const todayStr = new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
    // A date box hands over "2026-12-22"; print "December 22, 2026", same day.
    const day = (v) => this._longDateText(v);

    // ── Per-template payload shaping ──
    if (template === 'invoice') {
      const lines = (data.lineItems || data.lines || []).map(i => ({
        description: i.description || i.name || '',
        category:    i.category || '',
        quantity:    i.qty || i.quantity || 1,
        unit:        i.unit || 'ea',
        unitPrice:   Number(i.rate || i.unitPrice || 0),
        // The line's own total when it has one: qty × a rate already rounded
        // to the cent drifts off the quote (2026-12-22).
        lineTotal:   this._lineTotalCents(i) / 100,
      }));
      const subtotal = lines.reduce((s, l) => s + Math.round(l.lineTotal * 100), 0) / 100;
      const tax = Math.round(Number(data.tax || (subtotal * (data.taxRate || 0))) * 100) / 100;
      const picked = data.customerLines || null;
      const paymentsReceived = Number(data.paymentsReceived || 0);
      // doc-preflight's quote rounding / job-minimum row (2026-10-05); 0 for
      // every other caller. Same row shape as estimate.hbs.
      const rounding = Number(data.roundingAdjustment) || 0;
      const total = Math.round((subtotal + tax + rounding) * 100) / 100;
      const balanceDue = Math.round((total - paymentsReceived) * 100) / 100;
      const roundingRow = rounding ? {
        rounding, roundingLabel: data.roundingLabel || 'Rounding',
        roundingSign: rounding < 0 ? '−' : '', roundingAbs: Math.abs(rounding),
      } : {};
      // Blank due date → the ONE invoice due-date rule (deposit-rule.js
      // INVOICE_DUE_DAYS, 7 days), not "Upon receipt".
      const _drInv = window.NBDDepositRule;
      const dueStr = day(data.dueDate) || new Date(_drInv ? _drInv.invoiceDueDateMs(Date.now()) : Date.now() + 7 * 86400000)
        .toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
      return {
        coverTagline: 'Final billing<br>for your project.',
        coverSub:     (picked && !picked.show.line ? 'Your invoice, with' : 'Itemized invoice with') + ' payment detail and remaining balance. Pay online, by check, or by ACH.',
        preparedFor, preparedBy,
        projectMeta: [
          { label: 'Invoice Date', value: day(data.invoiceDate) || todayStr },
          { label: 'Invoice No.',  value: data.invoiceNumber || this._seededDocNumber('INV', [data.leadId, fullName, data.invoiceDate || todayStr]) },
          { label: 'Due',          value: dueStr },
        ],
        summary: {
          headline: 'Invoice for completed work.',
          body: data.notes || null,
        },
        invoice: {
          number: data.invoiceNumber, date: day(data.invoiceDate) || todayStr, dueDate: dueStr, status: data.status || 'due',
        },
        // The estimate's line picks: the picked rows and no other line, so a number left out is not sent.
        lines: picked ? [] : lines, picked, subtotal, tax, ...roundingRow, paymentsReceived, total, balanceDue,
        notes: data.notes || null,
        payUrl: data.payUrl || null,
      };
    }

    if (template === 'contract') {
      // doc-preflight's CONTRACT schema collects `paymentSchedule` as a free-text
      // textarea ("Payment Schedule / Terms" -- see doc-preflight.js DOC_SCHEMAS
      // .contract), not the {stage,due,amount} row shape this branch used to
      // assume, so it arrives here as a STRING and `.map()` threw. A prose
      // schedule has no discrete stage/amount to put in the table (an invented
      // $0.00 row would misstate the contract), so route the string into the
      // paymentTerms paragraph below (contract.hbs section "3 · Payment Terms")
      // instead -- only a real array populates the table.
      const scheduleIsArray = Array.isArray(data.paymentSchedule);
      const scheduleText = (!scheduleIsArray && typeof data.paymentSchedule === 'string')
        ? data.paymentSchedule.trim() : '';
      // Deposit rule (2026-09-25): doc pre-flight attaches the job's plan from
      // deposit-rule.js (its rows honor a rep-edited Deposit Amount), so the
      // Payment Schedule table carries real stages and amounts, and the
      // paragraph falls back to the rule — never the "Fifty percent (50%)"
      // literal that used to sit here regardless of job size or insurance.
      const plan = (data.depositPlan && Array.isArray(data.depositPlan.rows)) ? data.depositPlan : null;
      const planRows = plan ? plan.rows.map(r => ({
        stage: r.label,
        dueDescription: r.due || '',
        amount: r.amountCents != null ? r.amountCents / 100 : null,
        amountText: r.amountCents != null ? '' : (r.amountText || ''),
      })) : [];
      const _cpTerms = (() => {
        try {
          const cp = window._legal ? window._legal() : (window.NBD_COMPANY_PROFILE_DEFAULTS || {});
          return (cp && cp.paymentTermsContract) || '';
        } catch (_) { return ''; }
      })();
      const _rulePolicy = (window.NBDDepositRule && typeof window.NBDDepositRule.policyText === 'function')
        ? window.NBDDepositRule.policyText() : '';
      return {
        coverTagline: 'The work,<br>committed in writing.',
        coverSub:     'A complete agreement covering scope, price, schedule, payment terms, and warranty. Both parties sign at the foot.',
        preparedFor, preparedBy,
        projectMeta: [
          { label: 'Contract Date', value: day(data.contractDate) || todayStr },
          { label: 'Contract No.',  value: data.contractNumber || this._seededDocNumber('CT', [data.leadId, fullName, data.contractDate || todayStr]) },
          { label: 'Start',         value: day(data.startDate) || 'Upon execution' },
        ],
        contract: { number: data.contractNumber, date: day(data.contractDate) || todayStr, startDate: day(data.startDate), completionDate: day(data.completionDate) },
        scope: data.scope || null,
        roofDetails: this._roofDetailRows(data),
        roofColorLine: this._roofColorLine(data),
        contractPrice: Number(data.contractPrice || data.total || 0),
        paymentSchedule: scheduleIsArray ? data.paymentSchedule.map(p => ({
          stage: p.stage || p.label,
          dueDescription: p.due || p.dueDescription || '',
          amount: Number(p.amount || 0),
        })) : planRows,
        paymentTerms: data.paymentTerms || scheduleText || (plan && plan.summary) || _cpTerms || _rulePolicy,
        materials: data.materials || null,
        warranty: data.warranty || null,
        // The manufacturer warranty this job bought, its own line (2026-10-06).
        manufacturerWarranty: data.manufacturerWarranty || null,
        warrantyIsPledge: !!data.warrantyIsPledge,
        // NBD's Pledge (a promise, never a "lifetime warranty"), its own block.
        warrantyPledge: data.warrantyPledge || null,
        rightToCancel: data.rightToCancel || 'You, the buyer, may cancel this transaction at any time prior to midnight of the third business day after the date of this transaction. See the attached Notice of Cancellation form for an explanation of this right.',
        additionalTerms: data.additionalTerms || [],
        // Kentucky SB 153 / FTC Cooling-Off (2026-09-27). The FACTS the server
        // needs to decide which statutory blocks to print — functions/
        // render-pdf.js re-classifies them with its own copy of
        // ky-insurance-law.js (never trusting a client verdict to turn a
        // Kentucky signal off) and reads the contractor's address from the
        // tenant's companyProfile server-side.
        // The LOCAL signing date (tenant timezone, default America/New_York)
        // as "YYYY-MM-DD", so the server never re-derives it from UTC.
        transactionDate: data.contractDate || (() => {
          const J = window.NBDJurisdiction;
          if (!J) return todayStr;
          const cp = data.companyProfile || (window._legal ? window._legal() : window._companyProfile) || {};
          return J.isoDay(J.todayIn(J.resolveTimeZone(cp)));
        })(),
        jurisdiction: (() => {
          const j = (data.jurisdiction && typeof data.jurisdiction === 'object') ? data.jurisdiction : (this._jurisdiction(data) || {});
          return {
            address: address,
            zip: data.zip || '',
            jobType: data.jobType || (lead && lead.jobType) || '',
            claimNumber: data.claimNumber || (lead && lead.claimNumber) || '',
            insuranceCarrier: data.insuranceCompany || data.insuranceCarrier || (lead && (lead.insuranceCarrier || lead.insCarrier)) || '',
            kentucky: j.kentucky === true,
            insurance: j.insurance === true,
            kyInsurance: j.kyInsurance === true,
          };
        })(),
      };
    }

    if (template === 'changeOrder') {
      const itemsAdded = (data.itemsAdded || []).map(i => ({
        description: i.item || i.description || '',
        quantity:    i.qty || i.quantity || 1,
        unit:        i.unit || 'ea',
        unitPrice:   Number(i.price || i.unitPrice || 0),
        lineTotal:   Number(i.lineTotal || ((i.qty || 1) * (i.price || 0))),
      }));
      const itemsRemoved = (data.itemsRemoved || []).map(i => ({
        description: i.item || i.description || '',
        quantity:    i.qty || i.quantity || 1,
        unit:        i.unit || 'ea',
        unitPrice:   Number(i.price || i.unitPrice || 0),
        lineTotal:   Number(i.lineTotal || ((i.qty || 1) * (i.price || 0))),
      }));
      const addedTotal = itemsAdded.reduce((s, x) => s + x.lineTotal, 0);
      const removedTotal = itemsRemoved.reduce((s, x) => s + x.lineTotal, 0);
      // Same rule as the client renderer (renderChangeOrder), in cents: the
      // pre-flight collects one Change Amount and an optional New Total with no
      // item rows, so without items those figures drive the math; a typed New
      // Total wins, blank means original + change. Non-numbers count as 0, never
      // NaN (Grok QA 2026-12-20).
      const _c = (v) => { const n = Number(String(v == null ? '' : v).replace(/[^0-9.\-]/g, '')); return isFinite(n) ? Math.round(n * 100) : 0; };
      const _hasCoItems = itemsAdded.length > 0 || itemsRemoved.length > 0;
      const _netC = _hasCoItems ? Math.round((addedTotal - removedTotal) * 100) : _c(data.changeAmount);
      const _origC = _c(data.originalTotal);
      const _repNewC = _c(data.newTotal);
      const netChange = _netC / 100;
      const originalTotal = _origC / 100;
      const newTotal = ((!_hasCoItems && _repNewC !== 0) ? _repNewC : _origC + _netC) / 100;
      return {
        coverTagline: 'Scope changed.<br>Amended in writing.',
        coverSub:     'Amends the original contract referenced below. Work and pricing here are added to (or removed from) the previously agreed scope.',
        preparedFor, preparedBy,
        projectMeta: [
          { label: 'CO Date',         value: day(data.changeOrderDate) || todayStr },
          { label: 'CO No.',          value: data.changeOrderNumber || this._seededDocNumber('CO', [data.leadId, fullName, data.changeOrderDate || todayStr, data.originalContractNumber]) },
          { label: 'Original Contract', value: data.originalContractNumber || '—' },
        ],
        changeOrder: {
          number: data.changeOrderNumber,
          originalContractNumber: data.originalContractNumber,
          originalDate: day(data.originalContractDate),
        },
        description: data.changesDescription || data.description || 'Additional work identified during project execution.',
        itemsAdded, itemsRemoved,
        originalTotal, netChange, newTotal,
        scheduleImpact: data.scheduleImpact || 'No change to estimated completion date.',
      };
    }

    if (template === 'receipt') {
      // amountPaid is the pre-flight's field (same order as renderReceipt).
      const amount = Number(data.amountPaid || data.amount || data.paymentAmount || 0);
      const contractTotal = Number(data.contractTotal || 0);
      const priorPayments = Number(data.priorPayments || 0);
      const balanceRemaining = contractTotal ? Math.max(0, Math.round((contractTotal - priorPayments - amount) * 100) / 100) : null;
      // Same rule as renderReceipt: a known contract total decides, else the
      // rep's "settles the job in full" box.
      const paidInFull = contractTotal ? balanceRemaining === 0 : data.paidInFull === true;
      return {
        coverTagline: paidInFull ? 'Paid<br>in full.' : 'Payment<br>received.',
        coverSub:     'A record of payment posted to your project. Keep it with your project documents for warranty and tax purposes.',
        preparedFor, preparedBy,
        projectMeta: [
          { label: 'Receipt Date', value: day(data.paymentDate) || todayStr },
          { label: 'Receipt No.',  value: data.receiptNumber || this._seededDocNumber('RCT', [data.leadId, fullName, data.paymentDate || todayStr, amount]) },
          { label: 'Amount',       value: '$' + amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) },
        ],
        payment: {
          number: data.receiptNumber,
          date:   day(data.paymentDate) || todayStr,
          method: data.paymentMethod || 'Check',
          reference: data.paymentReference || data.checkNumber || '—',
        },
        amount,
        contractTotal: contractTotal || null,
        priorPayments,
        balanceRemaining,
        appliedTo: data.appliedTo || data.workPerformed || data.projectDescription || null,
      };
    }

    return null;
  },

  /**
   * Get raw HTML string for document (without opening window)
   * @param {string} type - Document type
   * @param {object} data - Merge field data
   * @returns {string} Complete HTML document
   */
  getHTML(type, data = {}) {
    // Try the dedicated template first, fall back to generic if the
    // extended templates file hasn't loaded yet (deferred script).
    let template = this[this.DOCUMENT_TYPES[type]?.template];
    if (!template && this.DOCUMENT_TYPES[type]) {
      template = this.renderGenericDoc; // fallback
    }
    if (!template && this.LEGACY_DOCUMENT_TYPES[type]) {
      template = this.renderGenericDoc; // unregistered type, old saved doc
      data = Object.assign({}, data, { _documentType: type });
    }
    if (!template) {
      console.error(`Unknown document type: ${type}`);
      return null;
    }
    if (!data.companyProfile) {
      // Prefer window._legal() so neutralized/party-substituted legal fields
      // reach the render functions; byte-identical for NBD.
      const _profileSrc = (window._legal ? window._legal() : window._companyProfile);
      data.companyProfile = (_profileSrc && typeof _profileSrc === 'object')
        ? _profileSrc
        : (window.NBD_COMPANY_PROFILE_DEFAULTS || {});
    }
    let html = template.call(this, data);
    // A blank form (generateBlank): an amount nobody typed is a line to write
    // on, the one totalPrice prints there, not "$0.00" (2026-12-22). The dark
    // Balance Due / Amount Received bands go white: a pen does not show on them.
    if (data._handFill && typeof html === 'string') {
      html = html.replace(/>[^<]+</g, (t) => t.replace(/[+−-]?\$0(?:\.00)?(?![\d.,]*\d)/g, '$$__________'))
        .replace('</head>', '<style>.inv-balance,.rct-paid{background:#fff!important;color:#12223D!important;border:2px solid #12223D;}</style></head>');
    }
    // Strip CSS comments from every <style> block before the document leaves
    // here. printCSS() already strips its own, but the per-renderer blocks in
    // this file shipped theirs ("NBD DOCUMENT STANDARD (locked …)" and other
    // internal notes) into the customer's saved HTML, where the words are
    // searchable document text — the receipt "BALANCE DUE" failure class
    // (CRM audit 2026-11-06, OR-F03). Comments only; no rule changes.
    return (typeof html === 'string')
      ? html.replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi, (m, open, css, close) => open + css.replace(/\/\*[\s\S]*?\*\//g, '') + close)
      : html;
  },

  /**
   * Open fill form modal, generate document on submit
   * @param {string} type - Document type
   */
  fillAndGenerate(type) {
    // 2026-12-18: an uploaded PDF template can stand in for the built-in
    // Roofing Contract (/pro/pdf-templates). Any failure keeps the built-in.
    if (type === 'contract' && !this._ptChecked) {
      this._ptChecked = true;
      return this._pdfTemplateFor('contract').then((id) => {
        if (id) { location.href = '/pro/pdf-templates?use=' + encodeURIComponent(id); return; }
        this.renderFillFormModal(type);
      }, () => this.renderFillFormModal(type));
    }
    if (type === 'contract' && this._ptContract) {
      location.href = '/pro/pdf-templates?use=' + encodeURIComponent(this._ptContract);
      return;
    }
    this.renderFillFormModal(type);
  },

  async _pdfTemplateFor(builtin) {
    if (!window._functions || !window._httpsCallable) {
      const mod = await import('/assets/vendor/firebase/10.12.2/firebase-functions.js');
      window._functions = window._functions || mod.getFunctions();
      window._httpsCallable = window._httpsCallable || mod.httpsCallable;
    }
    const r = await window._httpsCallable(window._functions, 'listPdfTemplates')({});
    const t = ((r && r.data && r.data.templates) || []).find((x) => x && x.replaces === builtin);
    this._ptContract = t ? t.id : '';
    return this._ptContract;
  },

  /**
   * Generate a blank copy of the template with placeholder lines
   * instead of filled data. User can print and fill by hand.
   * @param {string} type - Document type
   */
  async generateBlank(type) {
    // ── HYDRATION GATE (2026-09-14) ────────────────────────────────────────
    // Same pattern as generate() above (#1447/#1449): this._resolveCompany()
    // is a SYNCHRONOUS read of the company-profile brand doc, which
    // company-profile.js:276 seeds with the NBD DEFAULTS at parse time. This
    // function reads it FIVE times, below, BEFORE ever calling generate() —
    // and generate()'s own hydration gate is too late, because mergeFields()
    // spreads ...data LAST, so these pre-baked companyName/Phone/Email/
    // Website/Tagline values win over whatever generate() would have
    // produced after hydrating. A freshly-loaded tenant printing a blank
    // template can therefore get NBD's own identity on it.
    //
    // Gate here too, as the first statement, so _resolveCompany() below reads
    // a real tenant brand instead of the NBD defaults. Never blocks the rep:
    // a hydration failure falls through and renders with whatever brand is
    // available, exactly as before.
    try {
      if (window._companyProfileLoaded !== true && typeof window._loadCompanyProfile === 'function') {
        await window._loadCompanyProfile();
      }
    } catch (_) { /* render with what we have rather than blocking the rep */ }

    // Build blank data with underline placeholders for hand-fill
    const blankData = {
      _handFill: true,
      homeownerName: '________________________________',
      address: '________________________________',
      phone: '________________',
      email: '________________________________',
      projectDescription: '________________________________________________________________',
      totalPrice: '$__________',
      warrantyTier: '____________',
      warrantyTerms: '________________________________',
      startDate: '____ / ____ / ________',
      endDate: '____ / ____ / ________',
      signature: '________________________________',
      date: new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }),
      // Keep company info filled since that's the contractor's data
      companyName: this._resolveCompany().name,
      companyPhone: this._resolveCompany().phone,
      companyEmail: this._resolveCompany().email,
      companyWebsite: this._resolveCompany().website,
      companyTagline: this._resolveCompany().tagline
    };
    await this.generate(type, blankData);
  },

  /**
   * Merge template fields with data
   * @param {string} template - HTML template with {{field}} placeholders
   * @param {object} data - Data object
   * @returns {string} Merged HTML
   */
  // Shared HTML-escaper for user/lead-sourced values interpolated into document
  // HTML. Docs render via NBDDocViewer's <iframe srcdoc>, which executes scripts,
  // and lead fields can originate from PUBLIC intake (submitPublicLead) — so any
  // unescaped value is a stored-XSS vector. Mirrors the local _esc already used for
  // line-items / signers in this file.
  _escHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  },

  // Escape a multi-line companyProfile clause (legal/payment/warranty text)
  // then preserve author line breaks as <br/>. These come from
  // companyProfile/{tenant} (owner/admin-editable) and render into the
  // allow-scripts doc-viewer srcdoc, so they MUST be escaped before
  // interpolation (matches the escaped termsNote at the proposal terms block).
  _escClause(s) {
    return this._escHtml(s).replace(/\n/g, '<br/>');
  },

  // CRM-046 follow-up (Lincoln's second look, 2026-12-14): the proposal's
  // valid-through date as "January 13, 2027" (the label estimate-v2-ui.js
  // _v2ValidThrough prints). The estimate's saved validThrough ('YYYY-MM-DD',
  // bridged by doc-preflight.js) wins, so the proposal and the estimate cannot
  // disagree; without one, 30 days from the estimate's own created day
  // (issuedYmd, YYYY-MM-DD from doc-preflight.js, the day the homeowner
  // estimate page counts from too, Lincoln's third look); only without that,
  // 30 days from the proposal date, read as YYYY-MM-DD or long form
  // ("December 14, 2026", what pre-flight and the default fill).
  // Lives here so the Documents path needs no estimate UI. null = no real date.
  _validThroughLabel(savedYmd, dateStr, issuedYmd) {
    const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july',
      'august', 'september', 'october', 'november', 'december'];
    const utc = (y, m, d) => {
      const t = Date.UTC(y, m - 1, d), x = new Date(t);
      return (x.getUTCFullYear() === y && x.getUTCMonth() === m - 1 && x.getUTCDate() === d) ? t : null;
    };
    const parse = (v) => {
      const s = String(v == null ? '' : v).trim();
      let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
      if (m) return utc(+m[1], +m[2], +m[3]);
      m = /^([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})$/.exec(s);
      if (!m) return null;
      const w = m[1].toLowerCase();
      const mi = MONTHS.findIndex((n) => n.indexOf(w) === 0);
      return mi < 0 ? null : utc(+m[3], mi + 1, +m[2]);
    };
    let t = /^\d{4}-\d{2}-\d{2}$/.test(String(savedYmd || '')) ? parse(savedYmd) : null;
    if (t == null) {
      let from = /^\d{4}-\d{2}-\d{2}$/.test(String(issuedYmd || '')) ? parse(issuedYmd) : null;
      if (from == null) from = parse(dateStr);
      if (from != null) t = from + 30 * 86400000;
    }
    return t == null ? null : new Date(t).toLocaleDateString('en-US',
      { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  },

  // A typed money figure as people read it (Grok QA 2026-12-20: the proposal
  // printed a raw "12000"). Plain numbers, with or without $ and commas, become
  // "$12,000.00"; anything else ("TBD", blank) passes through untouched.
  _moneyText(v) {
    if (typeof v === 'number') return isFinite(v) ? '$' + v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '';
    const s = String(v == null ? '' : v).trim();
    if (!/^-?\$?\s*-?[\d,]*\.?\d+$/.test(s)) return s;
    const n = Number(s.replace(/[$,\s]/g, ''));
    return isFinite(n) ? (n < 0 ? '-' : '') + '$' + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : s;
  },

  // A date-input value ("2026-12-28") written out ("December 28, 2026").
  // Anything else passes through.
  _longDateText(v) {
    const s = String(v == null ? '' : v).trim();
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    if (!m) return s;
    return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });
  },

  mergeFields(template, data = {}) {
    // Provide defaults for common fields
    const mergedData = {
      date: new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }),
      homeownerName: '',
      address: '',
      phone: this._resolveCompany().phone,
      email: this._resolveCompany().email,
      projectDescription: '',
      totalPrice: '$0.00',
      warrantyTier: 'better',
      warrantyTerms: '',
      companyName: this._resolveCompany().name,
      companyPhone: this._resolveCompany().phone,
      companyEmail: this._resolveCompany().email,
      companyWebsite: this._resolveCompany().website,
      companyTagline: this._resolveCompany().tagline,
      ...data
    };

    // ONE pass (review 2026-11-18, item 7): a value is inserted once and never rescanned, so a homeowner named
    // "{{address}}" cannot expand to the address, and "$&" prints as typed (function replacer). A "{{" inside a value
    // is separated with a zero-width space so the pre-send placeholder scan does not read it as an unfilled token.
    // Escape values: placeholders carry scalar lead/company data into an HTML
    // template, so values are text. (Line-items/signature blocks are built
    // separately, not via {{placeholders}}.)
    return String(template).replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (m, key) => (Object.prototype.hasOwnProperty.call(mergedData, key)
      ? this._escHtml(mergedData[key]).split('{{').join('{\u200b{') : m));
  },

  // ============================================================================
  // SECTION 3: SHARED STYLING & UTILITIES
  // ============================================================================

  /**
   * Get shared CSS for all documents
   * @private
   * @returns {string} CSS styles
   */
  getSharedCSS() {
    return `
      <style>
        * {
          margin: 0;
          padding: 0;
          box-sizing: border-box;
        }

        html, body {
          font-family: 'Lato','Segoe UI',Helvetica,Arial,sans-serif;
          color: #333;
          line-height: 1.6;
          background: white;
        }

        /* min-height, NOT height: a fixed 11in box with overflow:hidden
           silently CLIPPED everything past one page — including the
           signature block, which renderContract emits last. Measured at
           375px: content 1799px tall in a 559px box, sig block at y=1733,
           container bottom y=1122, and nothing to scroll to. Remote
           signing could therefore never be completed on any screen size.
           @media print already overrides this with height:auto, which is
           why print/PDF output looked correct and the clip went unseen.
           The paper look (white page, shadow, letter width) is unchanged;
           the box now grows to fit its content instead of amputating it. */
        .document-container {
          max-width: 8.5in;
          min-height: 11in;
          margin: 20px auto;
          padding: 0.5in;
          background: white;
          box-shadow: 0 2px 8px rgba(0,0,0,0.15);
          overflow: visible;
          display: flex;
          flex-direction: column;
        }

        .document-header {
          position: relative;
          background: linear-gradient(180deg, ${this._resolveCompany().colors.primary} 0%, ${this._resolveCompany().colors.secondary} 100%);
          color: #fff;
          margin: -0.5in -0.5in 0.3in -0.5in;
          padding: 0.35in 0.5in 0.25in 0.5in;
          border-bottom: 6px solid ${this._resolveCompany().colors.accent};
        }

        .header-top {
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 0.3in;
          margin-bottom: 0.12in;
        }

        .header-logo {
          flex: 0 0 auto;
        }

        /* Logo: inline <img> backed by an inline data URI of the real
           NBD brand mark (docs/assets/images/nbd-logo.png, 1536x1024).
           Switched from <object> after we discovered the iframe srcdoc
           CSP includes object-src 'none', which blocks <object> from
           loading its data URI regardless of MIME. <img> + data: URIs
           are allowed by img-src. The source image has a lot of
           whitespace around it; object-fit:contain keeps the mark
           centered with breathing room in this header strip. */
        .nbd-logo-img {
          display: block;
          /* Source logo is 1.5:1 (1536x1024). Width is fixed; height is
             left to auto so the white card hugs the artwork. The
             previous explicit height:72px forced a 2.78:1 box, leaving
             wide empty white bars on either side of the centered
             contain-fitted image — read as "logo stretched". */
          width: 200px;
          height: auto;
          object-fit: contain;
          object-position: left center;
          /* White card so the navy-on-white logo stays legible
             against the navy gradient header below. */
          background: #fff;
          border-radius: 8px;
          padding: 6px 10px;
          box-sizing: border-box;
        }

        .header-info {
          font: 600 10px/1.55 'Helvetica Neue', Arial, sans-serif;
          text-align: right;
          color: rgba(255,255,255,.95);
          letter-spacing: .02em;
        }
        .header-info > div + div { margin-top: 1px; }

        .header-company-name {
          font: 800 18px/1.1 'Helvetica Neue', Arial, sans-serif;
          color: #fff;
          letter-spacing: .04em;
          text-transform: uppercase;
          margin: 0.08in 0 0 0;
        }
        .header-tagline {
          font: italic 400 11px/1.3 'Lato','Segoe UI',Helvetica,Arial,sans-serif;
          color: ${this._resolveCompany().colors.accent};
          margin-top: 2px;
        }

        .header-contact-row {
          font: 600 10px/1.4 'Helvetica Neue', Arial, sans-serif;
          color: rgba(255,255,255,.85);
          margin-top: 0.08in;
          padding-top: 0.06in;
          border-top: 1px solid rgba(255,255,255,.18);
          letter-spacing: .02em;
        }

        .document-title {
          font: 800 26px/1.1 'Helvetica Neue', Arial, sans-serif;
          color: ${this._resolveCompany().colors.secondary};
          text-align: center;
          margin: 0.25in 0 0.08in 0;
          text-transform: uppercase;
          letter-spacing: 2px;
          position: relative;
          padding-bottom: 0.12in;
        }
        .document-title:after {
          content: "";
          display: block;
          width: 64px;
          height: 4px;
          background: ${this._resolveCompany().colors.accent};
          margin: 0.1in auto 0 auto;
          border-radius: 2px;
        }

        .document-subtitle {
          font: 600 12px/1.4 'Helvetica Neue', Arial, sans-serif;
          text-align: center;
          color: ${this._resolveCompany().colors.primary};
          margin-bottom: 0.22in;
          letter-spacing: .04em;
        }

        /* The second half of the clip: a flex child with overflow:hidden
           inside the fixed-height container above. Both had to go for the
           signature block to be reachable. */
        .document-content {
          flex: 1;
          overflow: visible;
          font-size: 11px;
        }

        .section {
          margin-bottom: 0.22in;
          padding: 0.12in 0.18in;
          border-left: 4px solid ${this._resolveCompany().colors.accent};
          background: linear-gradient(90deg, ${this._rgba(this._resolveCompany().colors.accent, '.04')} 0%, ${this._rgba(this._resolveCompany().colors.accent, '0')} 60%);
          border-radius: 0 6px 6px 0;
        }

        .section-title {
          font: 800 13px/1.1 'Helvetica Neue', Arial, sans-serif;
          color: ${this._resolveCompany().colors.primary};
          margin-bottom: 0.12in;
          text-transform: uppercase;
          letter-spacing: 1.2px;
          padding-bottom: 0.06in;
          position: relative;
          display: inline-block;
          padding-right: 0.3in;
        }
        .section-title:after {
          content: "";
          position: absolute;
          left: 0; bottom: 0;
          width: 28px; height: 3px;
          background: ${this._resolveCompany().colors.accent};
          border-radius: 2px;
        }

        .summary-text {
          font-size: 11px;
          line-height: 1.5;
          margin: 0.1in 0;
          color: #333;
        }

        .scope-list {
          list-style: none;
          margin: 0.1in 0;
        }

        .scope-list li {
          margin: 0.08in 0;
          padding-left: 0.25in;
        }

        .scope-list li:before {
          content: "•";
          color: ${this._resolveCompany().colors.accent};
          font-weight: bold;
          margin-right: 0.1in;
          margin-left: -0.25in;
        }

        /* TABLE STYLING */
        table {
          width: 100%;
          border-collapse: collapse;
          margin: 0.15in 0;
          font-size: 11px;
        }

        table thead {
          background-color: ${this._resolveCompany().colors.primary};
          color: white;
        }

        table th {
          padding: 0.1in;
          text-align: left;
          font-weight: bold;
          border: 1px solid ${this._resolveCompany().colors.primary};
        }

        table td {
          padding: 0.08in 0.1in;
          border: 1px solid ${this._resolveCompany().colors.borderGray};
        }

        table tr:nth-child(even) {
          background-color: ${this._resolveCompany().colors.lightGray};
        }

        .total-row {
          background-color: #fff;
          font-weight: bold;
          border-top: 2px solid ${this._resolveCompany().colors.primary};
        }

        .price-column {
          text-align: right;
        }

        .total-price {
          font-size: 14px;
          color: ${this._resolveCompany().colors.accent};
          font-weight: bold;
        }

        /* WARRANTY BADGE */
        .warranty-badge {
          display: inline-block;
          padding: 0.15in 0.25in;
          background-color: ${this._resolveCompany().colors.accent};
          color: white;
          border-radius: 4px;
          font-weight: bold;
          font-size: 12px;
          margin: 0.1in 0;
        }

        .warranty-details {
          background-color: ${this._resolveCompany().colors.lightGray};
          border-left: 3px solid ${this._resolveCompany().colors.primary};
          padding: 0.15in;
          margin: 0.1in 0;
          font-size: 10px;
          line-height: 1.5;
        }

        /* PHOTO ZONES */
        .photo-zone {
          border: 2px dashed ${this._resolveCompany().colors.borderGray};
          background-color: ${this._resolveCompany().colors.lightGray};
          padding: 0.2in;
          text-align: center;
          min-height: 1.5in;
          display: flex;
          align-items: center;
          justify-content: center;
          color: #999;
          font-size: 10px;
          margin: 0.1in 0;
        }

        .photo-zone.has-image {
          border: 1px solid ${this._resolveCompany().colors.borderGray};
          background: white;
        }

        .photo-zone img {
          max-width: 100%;
          max-height: 1.5in;
        }

        .photo-grid {
          display: grid;
          grid-template-columns: repeat(2, 1fr);
          gap: 0.15in;
          margin: 0.15in 0;
        }

        .photo-grid.three-col {
          grid-template-columns: repeat(3, 1fr);
        }

        /* A numbered photo with its date and caption (renderPhotoGrid) */
        .photo-figure { break-inside: avoid; page-break-inside: avoid; }
        .photo-figure .photo-zone { margin: 0 0 0.05in; }
        .photo-figure-cap { font-size: 9px; color: #555; line-height: 1.35; }
        .photo-figure-text { color: #222; }

        /* SIGNATURE BLOCKS */
        .signature-block {
          margin: 0.25in 0;
          font-size: 10px;
        }

        .signature-line {
          display: flex;
          justify-content: space-between;
          margin-bottom: 0.15in;
        }

        .sig-field {
          flex: 1;
          margin-right: 0.3in;
        }

        .sig-field:last-child {
          margin-right: 0;
        }

        .sig-underline {
          border-bottom: 1px solid #333;
          width: 100%;
          height: 0.4in;
          margin-bottom: 0.05in;
        }

        .sig-label {
          font-size: 9px;
          color: #666;
          font-weight: bold;
        }

        /* FOOTER */
        .document-footer {
          margin: 0.2in -0.5in -0.5in -0.5in;
          padding: 0.18in 0.5in;
          text-align: center;
          font: 600 10px/1.4 'Helvetica Neue', Arial, sans-serif;
          color: rgba(255,255,255,.92);
          background: linear-gradient(180deg, ${this._resolveCompany().colors.secondary} 0%, ${this._resolveCompany().colors.primary} 100%);
          border-top: 4px solid ${this._resolveCompany().colors.accent};
          letter-spacing: .04em;
        }
        .document-footer .footer-brand {
          display: block;
          font: 800 11px/1.2 'Helvetica Neue', Arial, sans-serif;
          color: #fff;
          letter-spacing: .1em;
          text-transform: uppercase;
          margin-bottom: 3px;
        }

        .footer-page-number {
          display: inline-block;
          margin: 0 0.2in;
          color: rgba(255,255,255,.7);
        }

        .footer-credit {
          display: block;
          font-size: 9px;
          color: rgba(255,255,255,.65);
          margin-top: 0.04in;
          letter-spacing: .06em;
        }

        /* ACTION BAR — fixed top bar with Close + Print/Save */
        .doc-action-bar {
          position: fixed;
          top: 0; left: 0; right: 0;
          height: 56px;
          background: ${this._resolveCompany().colors.primary};
          display: flex;
          align-items: center;
          justify-content: space-between;
          padding: 0 20px;
          z-index: 1000;
          box-shadow: 0 2px 12px rgba(0,0,0,0.3);
          font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
        }
        .doc-action-bar .doc-bar-left {
          display: flex; align-items: center; gap: 12px;
        }
        .doc-action-bar .doc-bar-right {
          display: flex; align-items: center; gap: 10px;
        }
        .doc-bar-btn {
          padding: 10px 20px;
          border: none; border-radius: 6px;
          font-size: 13px; font-weight: 700;
          cursor: pointer; transition: all 0.15s;
          text-transform: uppercase; letter-spacing: 0.04em;
        }
        .doc-bar-btn:active { transform: scale(0.96); }
        .doc-bar-close {
          background: rgba(255,255,255,0.15);
          color: white;
        }
        .doc-bar-close:hover { background: rgba(255,255,255,0.25); }
        .doc-bar-print {
          background: ${this._resolveCompany().colors.accent};
          color: white;
        }
        .doc-bar-print:hover { opacity: 0.9; }
        .doc-bar-title {
          color: rgba(255,255,255,0.8);
          font-size: 14px; font-weight: 600;
        }

        /* Push content below action bar */
        .document-container {
          margin-top: 66px !important;
        }

        /* Legacy print button (hidden, replaced by action bar) */
        .print-button-container { display: none; }

        /* PRINT MEDIA */
        @media print {
          body {
            margin: 0;
            padding: 0;
            background: white;
          }

          .doc-action-bar {
            display: none;
          }

          .print-button-container {
            display: none;
          }

          .document-container {
            margin-top: 0 !important;
          }

          .document-container {
            max-width: 100%;
            height: auto;
            margin: 0;
            padding: 0;
            box-shadow: none;
            page-break-after: always;
          }

          /* The page number is the printer's own count, so it is right on every
             page. The foot margin is the room it prints in. */
          @page {
            margin: 0 0 0.3in 0;
            size: letter;
            @bottom-right {
              content: "Page " counter(page) " of " counter(pages);
              font: 8px Helvetica, Arial, sans-serif;
              color: #666;
              padding-right: 0.5in;
            }
          }
        }

        /* CONDITION GRADES */
        .condition-grade {
          display: inline-block;
          padding: 0.15in 0.25in;
          border-radius: 4px;
          font-weight: bold;
          color: white;
          margin: 0.05in 0;
        }

        .grade-a {
          background-color: #28a745;
        }

        .grade-b {
          background-color: #ffc107;
          color: #333;
        }

        .grade-c {
          background-color: #fd7e14;
        }

        .grade-d {
          background-color: #dc3545;
        }

        .grade-f {
          background-color: #6f42c1;
        }

        .urgency-immediate {
          color: #dc3545;
          font-weight: bold;
        }

        .urgency-monitor {
          color: #ffc107;
          font-weight: bold;
        }

        .urgency-good {
          color: #28a745;
          font-weight: bold;
        }

        /* HORIZONTAL RULE */
        hr {
          border: none;
          border-top: 1px solid ${this._resolveCompany().colors.borderGray};
          margin: 0.15in 0;
        }

        /* Credential / manufacturer badge row — same markup and asset
           lookup as affiliateRow() in document-generator-templates.js
           (window.NBD_BADGE_ASSETS, generated by scripts/build-badge-assets.js),
           just re-skinned to this engine's box-model (${this._resolveCompany().colors.rule}
           hairlines vs. that file's short CSS-var aliases). Kept in step by
           hand since the two template engines don't share a stylesheet. */
        .affiliates { display:flex; justify-content:center; align-items:center; gap:14px;
          flex-wrap:wrap; margin:0.3in 0 0.1in 0; }
        .affiliate { border:1px solid ${this._resolveCompany().colors.rule}; border-radius:6px;
          background:#fff; padding:8px 14px; text-align:left; }
        .affiliate-name { font:700 11px/1.3 'Helvetica Neue', Arial, sans-serif;
          color:${this._resolveCompany().colors.primary}; letter-spacing:0.04em; }
        .affiliate-num { font-size:10px; color:${this._resolveCompany().colors.grey}; margin-top:2px; }
        .affiliate-badge { display:flex; flex-direction:column; align-items:center; justify-content:center; padding:6px 12px 8px; }
        .affiliate-badge-img { display:block; height:52px; width:auto; }
        .affiliate-badge-num { font-size:10px; color:${this._resolveCompany().colors.grey}; margin-top:5px; letter-spacing:0.02em; }
      </style>
    `;
  },

  // ============================================================================
  // SECTION 4: BRAND COMPONENTS (HEADER, FOOTER, LOGO, etc.)
  // ============================================================================

  /**
   * Origin for absolute asset URLs. Docs render inside the
   * universal viewer (often `about:blank` / srcdoc), where relative
   * paths can't resolve. We bake the parent origin in at render time
   * so the logo loads regardless of viewer context. Falls back to
   * the production host for headless/server-side renders.
   * @private
   */
  _assetOrigin() {
    try {
      if (typeof window !== 'undefined' && window.location && window.location.origin && window.location.origin !== 'null') {
        return window.location.origin;
      }
    } catch (_) {}
    return 'https://nobigdealwithjoedeal.com';
  },

  /**
   * Inject the signature widget script + supporting CSS into a
   * rendered document HTML. Called by generate() only when
   * data.signers is populated, so templates that never opt in pay
   * zero overhead. The widget script lives at /pro/js/signature-widget.js
   * and is loaded via absolute URL so it works inside the srcdoc
   * iframe (null origin) used by NBDDocViewer.
   * @private
   */
  _injectSignatureAssets(html) {
    if (typeof html !== 'string' || !html.length) return html;
    const scriptSrc = this._assetOrigin() + '/pro/js/signature-widget.js';
    // The CSS text is the twinned module's constant when it is loaded (functions/attic-gate.js holds the same text and accepts this
    // block in a stored attic form only when it equals it); the literal below is that same text, for a page without attic-ack.js.
    const AA = (typeof window !== 'undefined' && window.NBDAtticAck) || null;
    const sigCss = AA && typeof AA.SIG_STYLES_CSS === 'string' ? AA.SIG_STYLES_CSS :
      '.nbd-sig-block{margin:0.2in 0 0.4in;padding:0;page-break-inside:avoid;}' +
      '.nbd-sig-label{font-size:11px;font-weight:700;color:#1A3057;margin-bottom:6px;text-transform:uppercase;letter-spacing:.04em;}' +
      '.nbd-sig-canvas{display:block;width:100%;height:120px;border:1px dashed #999;border-radius:6px;background:#fafafa;cursor:crosshair;box-sizing:border-box;touch-action:none;}' +
      '.nbd-sig-img{display:block;max-width:100%;height:auto;background:#fff;border-bottom:1px solid #1A3057;padding-bottom:4px;}' +
      '.nbd-sig-controls{margin-top:6px;display:flex;gap:8px;align-items:center;}' +
      '.nbd-sig-controls button{font-size:11px;padding:4px 10px;background:#fff;border:1px solid #ccc;border-radius:4px;cursor:pointer;font-family:inherit;}' +
      '.nbd-sig-controls button:hover{background:#f5f5f5;}' +
      '.nbd-sig-state{font-size:10px;color:#2d7a2d;font-weight:600;margin-left:auto;}' +
      '.nbd-sig-date{margin-top:4px;font-size:10px;color:#666;font-style:italic;}' +
      '.nbd-sig-print-name{margin-top:8px;font-size:10px;color:#666;}' +
      '@media print{.nbd-sig-controls,.nbd-sig-state{display:none!important;}.nbd-sig-canvas{border:1px solid #333;background:#fff;}}';
    const css = '<style id="nbd-sig-styles">' + sigCss + '</style>';
    const scriptTag = '<script src="' + scriptSrc + '" defer></' + 'script>';
    let out = html;
    if (/<\/head>/i.test(out)) {
      out = out.replace(/<\/head>/i, css + '</head>');
    } else if (/<body[^>]*>/i.test(out)) {
      out = out.replace(/<body[^>]*>/i, function (m) { return m + css; });
    } else {
      out = css + out;
    }
    if (/<\/body>/i.test(out)) {
      out = out.replace(/<\/body>/i, scriptTag + '</body>');
    } else {
      out += scriptTag;
    }
    return out;
  },

  /**
   * Resolve the active letterhead identity by merging
   * NBD_COMPANY_PROFILE_DEFAULTS / window._companyProfile overrides
   * on top of the hardcoded NBDDocGen.COMPANY constant. Render
   * helpers (renderHeader, renderFooter, renderCustomerReport) call
   * this so editing Settings → Company Profile → Letterhead updates
   * every template at once. Empty profile fields fall through to the
   * COMPANY defaults so the existing behavior is preserved for reps
   * who never touch the Settings panel.
   * @param {object} data - Merge field data (data.companyProfile preferred)
   * @returns {{name:string,phone:string,email:string,website:string,address:string,license:string,tagline:string}}
   */
  _letterhead(data) {
    const cp = (data && data.companyProfile)
      || (typeof window !== 'undefined' && (window._legal ? window._legal() : window._companyProfile))
      || {};
    const C = this._resolveCompany();
    const pick = (override, fallback) => {
      const o = (override == null ? '' : String(override)).trim();
      return o || fallback || '';
    };
    // Escape the tenant-editable letterhead fields at the source: every consumer
    // (renderHeader/renderFooter/contract header) interpolates them into an
    // <iframe srcdoc> (allow-scripts) via NBDDocViewer, so an unescaped
    // companyProfile value (e.g. businessName '<img src=x onerror=…>') is stored
    // HTML injection. `address` stays raw here — it's escaped at each usage site
    // (it can also come from public lead intake via data.address).
    const esc = (s) => this._escHtml(s);
    return {
      name:    esc(pick(cp.businessName,    C.name)),
      phone:   esc(pick(cp.businessPhone,   C.phone)),
      email:   esc(pick(cp.businessEmail,   C.email)),
      website: esc(pick(cp.businessWebsite, C.website)),
      address: pick(cp.businessAddress, C.address),
      license: esc(pick(cp.businessLicense, '')),
      // NBD keeps the original resolution (cp.tagline — the editable shop-wide
      // marketing tagline — wins). A non-NBD tenant uses ONLY its brand-resolved
      // tagline: cp.tagline falls through the merged-profile DEFAULTS to NBD's
      // "No Big Deal — We've Got You Covered", which printed on every stranger
      // tenant's letterhead/footer (gauntlet gap; same M1 leak already fixed in
      // document-generator-templates.js:889-896 — this mirrors that fix).
      tagline: esc((C.name === 'No Big Deal Home Solutions')
        ? pick(cp.tagline, C.tagline)
        : (C.tagline || ''))
    };
  },

  /**
   * Render NBD logo + textual fallback. The text fallback ships
   * inside the same anchor so if the image fails (offline, CSP) the
   * customer still sees a readable brand mark — no JS error handler
   * needed (strict CSP blocks inline onerror anyway).
   * @private
   * @returns {string} HTML
   */
  renderNBDLogo() {
    // Inline data URI of the REAL company logo (docs/assets/images/nbd-logo.png).
    // Uses <img> instead of <object> because the doc viewer's iframe srcdoc
    // CSP includes `object-src 'none'`, which blocks <object> entirely. The
    // img-src directive allows `data:`, so inline data URIs through <img>
    // work. The actual logo bytes live in nbd-logo-asset.js, which is loaded
    // before any document render and exposes window.NBD_LOGO_DATA_URI.
    const src = this._logoSrc();
    // A logo-less tenant gets NO <img> at all — src="" renders a broken-image
    // box on their paper (_logoSrc deliberately blanks for non-NBD, M1).
    if (!src) return '';
    return `<img class="nbd-logo-img" src="${src}" alt="${this._resolveCompany().name}" />`;
  },

  /**
   * Render branded document header
   * @param {object} data - Header data
   * @returns {string} HTML
   */
  renderHeader(data = {}) {
    const L = this._letterhead(data);
    // The COMPANY's address. data.address is the customer's property, and it
    // printed here as if it were ours (2026-12-22).
    const address = L.address;
    // Escape: `address` is free text and this header is
    // rendered into an <iframe srcdoc> (allow-scripts) by NBDDocViewer — an
    // unescaped value is stored XSS. Matches the escaped sibling at the
    // proposal title row (this._escHtml(merged.address)).
    const showAddress = address ? ` &middot; ${this._escHtml(address)}` : '';

    return `
      <div class="document-header">
        <div class="header-top">
          <div class="header-logo">
            ${this.renderNBDLogo()}
          </div>
          <div class="header-info">
            ${L.phone ? `<div>${L.phone}</div>` : ''}
            ${L.email ? `<div>${L.email}</div>` : ''}
            ${L.website ? `<div>${L.website}</div>` : ''}
          </div>
        </div>
        <div class="header-company-name">${L.name}</div>
        <div class="header-tagline">${L.tagline}</div>
        <div class="header-contact-row">
          ${[L.phone, L.email, L.website].filter(Boolean).join(' &nbsp;|&nbsp; ')}${showAddress}
        </div>
      </div>
    `;
  },

  /** The tenant's registered entity (Company Profile brand.entityName), raw text; '' when it has set none. */
  _legalEntityName() {
    try { return String(((typeof window._brand === 'function' && window._brand()) || {}).entityName || '').trim(); } catch (_) { return ''; }
  },

  /**
   * Render branded document footer
   * @param {object} data - Footer data. pageNumber is optional: the printed
   *   "Page X of Y" comes from the @page rule in the print CSS.
   * @returns {string} HTML
   */
  renderFooter(data = {}) {
    const L = this._letterhead(data);
    // Money and claim paper names the legal entity (CRM-060); no entity set: the brand name, as before.
    const footName = (data.legalName && this._escHtml(this._legalEntityName())) || L.name;
    const pageNum = data.pageNumber || '';
    const pageText = pageNum ? `<span class="footer-page-number">Page ${pageNum}</span>` : '';
    const licenseLine = L.license ? `<div class="footer-license">License #${L.license}</div>` : '';

    return `
      <div class="document-footer">
        <span class="footer-brand">${footName}</span>
        <div>${[L.phone, L.email, L.website].filter(Boolean).join(' &nbsp;|&nbsp; ')}</div>
        ${licenseLine}
        ${pageText}
        <span class="footer-credit">${L.tagline}</span>
      </div>
    `;
  },

  /**
   * PR3b: fetch this lead's previously-saved signatures (written by
   * onPersistFinalized to leads/{leadId}/signatures/{role}). Returns a
   * { role: pngDataURL } map, or {} on any miss. Best-effort — a fetch
   * failure must never block doc generation.
   */
  async _fetchSavedSignatures(leadId) {
    const out = {};
    try {
      if (!leadId || !window.db || !window.collection || !window.getDocs) return out;
      const snap = await window.getDocs(window.collection(window.db, 'leads', leadId, 'signatures'));
      snap.forEach(d => {
        const v = d.data();
        if (v && v.png) out[d.id] = v.png;
      });
    } catch (e) {
      console.warn('[NBDDocGen] saved-signature fetch failed:', e && e.message);
    }
    return out;
  },

  /**
   * Render signature block with multiple signers
   * @param {array} signers - Array of signer names/titles
   * @returns {string} HTML
   */
  renderSignatureBlock(signers = ['Homeowner', 'Contractor'], opts) {
    // Clause set v1 (flag docClauseSetV1, contract only): each label sits ABOVE its own signature line, the contractor
    // line is labelled "Contractor" and the legal-party caption ("<entity> d/b/a <name> - By: <signer>, <title>") sits
    // directly under that line; a second "Homeowner" is the co-owner. The data-nbd-sig attributes are not touched.
    const v1p = opts && opts.v1party;
    let homeCount = 0;
    const shown = (raw) => {
      if (v1p && raw === v1p.signerLabel) return { label: 'Contractor', caption: v1p.signerLabel };
      if (v1p && raw === 'Homeowner') { homeCount++; if (homeCount > 1) return { label: 'Homeowner (co-owner)', caption: '' }; }
      return { label: raw, caption: '' };
    };
    // Signers may be strings (legacy: static sig-line + printed label)
    // or config objects (new: interactive canvas widget). Object shape:
    //   { role: 'homeowner', label: 'Homeowner', required: true }
    // When ANY entry is an object we render interactive blocks for the
    // whole set — signature-widget.js (loaded by _injectSignatureAssets)
    // wires up draw/clear/undo and the Finalize postMessage handler.
    const isInteractive = signers.some(s => s && typeof s === 'object');
    let html = '<div class="signature-block">';

    if (isInteractive) {
      const escAttr = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => (
        { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
      ));
      const escRole = v => String(v == null ? '' : v).replace(/[^A-Za-z0-9_\-]/g, '');
      signers.forEach(signer => {
        const isObj = signer && typeof signer === 'object';
        const role = escRole(isObj ? signer.role : String(signer).toLowerCase().replace(/[^a-z0-9]+/g, '-'));
        const label = escAttr(this._deBrandSignerLabel(isObj ? (signer.label || signer.role) : signer));
        const required = isObj ? signer.required !== false : true;
        const sh = v1p ? shown(this._deBrandSignerLabel(isObj ? (signer.label || signer.role) : signer)) : null;
        const shownLabel = sh ? escAttr(sh.label) : label;
        const capHtml = sh && sh.caption ? '<div class="sig-caption">' + escAttr(sh.caption) + '</div>' : '';
        html += `
          <div class="nbd-sig-block" data-nbd-sig="${role}" data-label="${label}" data-required="${required ? 'true' : 'false'}">
            <div class="nbd-sig-label">${shownLabel}${required ? '' : ' <span style="font-weight:400;color:#888;text-transform:none;letter-spacing:0;">(optional)</span>'}</div>
            <canvas class="nbd-sig-canvas"></canvas>${capHtml}
            <div class="nbd-sig-controls">
              <button type="button" data-nbd-sig-action="clear">Clear</button>
              <button type="button" data-nbd-sig-action="undo">Undo last stroke</button>
              <span class="nbd-sig-state"></span>
            </div>
            <div class="nbd-sig-print-name">Print Name &amp; Date</div>
          </div>
        `;
      });
    } else {
      signers.forEach(signer => {
        if (v1p) {
          const sh = shown(this._deBrandSignerLabel(signer));
          html += `
          <div class="sig-role">${this._escHtml(sh.label)}</div>
          <div class="signature-line">
            <div class="sig-field">
              <div class="sig-underline"></div>
              <div class="sig-label">Signature</div>
            </div>
            <div class="sig-field">
              <div class="sig-underline"></div>
              <div class="sig-label">Date</div>
            </div>
          </div>${sh.caption ? '<div class="sig-caption">' + this._escHtml(sh.caption) + '</div>' : ''}
        `;
          return;
        }
        html += `
          <div class="signature-line">
            <div class="sig-field">
              <div class="sig-underline"></div>
              <div class="sig-label">Signature</div>
            </div>
            <div class="sig-field">
              <div class="sig-underline"></div>
              <div class="sig-label">Date</div>
            </div>
          </div>
          <div style="font-size: 10px; margin-bottom: 0.15in; color: #666;">
            <strong>${this._escHtml(this._deBrandSignerLabel(signer))}</strong>
          </div>
        `;
      });
    }

    html += '</div>';
    return html;
  },

  /**
   * Render photo grid
   * @param {array} photos - Array of photo URLs or null
   * @param {number} columns - Number of columns (2 or 3)
   * @returns {string} HTML
   */
  renderPhotoGrid(photos = [], columns = 2) {
    // 2026-12-29: every photo prints as a numbered figure with its
    // date and the rep's caption, and NO photos prints nothing at all (the
    // caller drops the section) instead of empty "Photo" boxes. The
    // pre-flight photo selector hands over photo RECORDS ({ id, url, … });
    // a bare URL string still works (no caption or date to print).
    const list = (Array.isArray(photos) ? photos : [])
      .map(p => (typeof p === 'string' ? { url: p } : p))
      .filter(p => p && typeof p.url === 'string' && p.url);
    if (!list.length) return '';
    const colClass = columns === 3 ? 'three-col' : '';
    let html = `<div class="photo-grid ${colClass}">`;
    list.forEach((photo, i) => {
      const safe = this._photoSrc(photo).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      const cap = this._photoCaption(photo);
      const when = this._photoDateLine(photo);
      html += `<div class="photo-figure">` +
        `<div class="photo-zone has-image"><img src="${safe}" alt="${this._escHtml(cap || ('Photo ' + (i + 1)))}" /></div>` +
        `<div class="photo-figure-cap"><strong>Photo ${i + 1}</strong>${when ? ' &middot; ' + this._escHtml(when) : ''}` +
        (cap ? `<div class="photo-figure-text">${this._escHtml(cap)}</div>` : '') + `</div></div>`;
    });
    html += '</div>';
    return html;
  },

  /**
   * A document's picked photos: the pre-flight hands over the records, which
   * carry the caption and the date, plus a bare URL list. Records win. Pure.
   */
  _docPhotos(d) {
    if (d && Array.isArray(d.photos) && d.photos.length) return d.photos;
    return (d && Array.isArray(d.photoUrls)) ? d.photoUrls : [];
  },

  /**
   * The picture a paper prints: the resized copy when there is one. It has no
   * EXIF block; the original upload can hold the GPS position. Pure.
   */
  _photoSrc(p) {
    const u = (p && p.urls) || {};
    return String([u.full, u.med].find((v) => /^https?:/i.test(String(v || ''))) || (p && p.url) || '');
  },

  /**
   * The caption printed under a photo: the rep's own words, never the AI's,
   * through the same claim-wording filter the photo report uses (some of these
   * papers go to an insurer). No filter loaded, no caption: the number and the
   * date still print.
   */
  _photoCaption(p) {
    const cap = String((p && (p.homeownerCaption || p.description || p.caption)) || '').trim();
    const CW = window.NBDClaimWording;
    return (cap && CW && typeof CW.cleanText === 'function') ? String(CW.cleanText(cap) || '').trim() : '';
  },

  /**
   * "Taken Oct 4, 2026" from a capture time; "Uploaded Oct 4, 2026" when the
   * only date is the upload's write time — an upload date must not
   * read as the day the photo was taken. '' with no date. Pure.
   */
  _photoDateLine(p) {
    const ms = (v) => {
      if (v == null || v === '') return 0;
      if (typeof v === 'number') return isFinite(v) ? v : 0;
      if (typeof v.toMillis === 'function') return v.toMillis();
      if (typeof v.seconds === 'number') return v.seconds * 1000;
      if (typeof v.getTime === 'function') return v.getTime();
      if (typeof v === 'string') { const t = Date.parse(v); return isNaN(t) ? 0 : t; }
      return 0;
    };
    const fmt = (t) => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    if (!p) return '';
    // A picked file's 'device' clock is the upload's, not the shutter's: the
    // same rule as photo-report.js _dateLabel.
    const clock = p.capturedAtSource === 'device' && (p.filename || p.name);
    const taken = ms(p.exif && p.exif.takenAt) || ms(p.takenAt) || (clock ? 0 : ms(p.capturedAt));
    if (taken) return 'Taken ' + fmt(taken);
    const up = ms(p.capturedAt) || ms(p.createdAt) || ms(p.uploadedAt) || ms(p.date);
    return up ? 'Uploaded ' + fmt(up) : '';
  },

  /**
   * Render warranty badge and details
   * Two separate lines (Jo, 2026-10-06: "I offer a lifetime warranty but
   * that's the NBD Pledge. My system warranties are based on package selected
   * and if extended manufacturer warranty was sold."):
   *   workmanship  — NBD: the NBD Pledge (Economy: 1-year labor). Another
   *                  company (tenant-rules.js): its OWN configured sentence,
   *                  or no workmanship line — never NBD's lifetime ladder.
   *   manufacturer — the warranty this job bought, from the estimate's line
   *                  items (data.estimateLineItems) + data.extendedWarranty;
   *                  nothing known → "per manufacturer — see your estimate".
   * @param {string} tier - Warranty tier (economy, good, better, best, beyond)
   * @param {object} [data] - the document's merge data (line items, extended warranty)
   * @returns {string} HTML
   */
  renderWarrantyBadge(tier = 'better', data, opts) {
    const cfg = (typeof window !== 'undefined') ? window.NBD_ESTIMATE_CONFIG : null;
    const TR = (typeof window !== 'undefined') ? window.NBDTenantRules : null;
    const tenant = !!(TR && typeof TR.isPlatformTenant === 'function' && TR.isPlatformTenant() === false);
    const own = (fn) => (tenant && typeof TR[fn] === 'function') ? TR[fn](tier) : null;
    const label = (cfg && typeof cfg.tierLabel === 'function')
      ? cfg.tierLabel(tier)
      : (own('labelOverride') || ({ economy: 'Economy', good: 'Standard', better: 'Preferred', best: 'Elite', beyond: 'Beyond' })[tier] || tier);
    const lines = (TR && typeof TR.warrantyLines === 'function')
      ? TR.warrantyLines({ tier, isNbd: !tenant, lineItems: data && data.estimateLineItems, extendedWarranty: data && data.extendedWarranty })
      : { workmanship: null, manufacturer: 'Manufacturer warranty: ' + (tier === 'economy'
        ? 'the shingle manufacturer’s standard limited warranty on the shingles; no system warranty'
        : (tier === 'beyond' ? 'TAMKO HailGuard hail warranty on the TAMKO HailGuard shingles (manufacturer terms apply)' : 'per manufacturer — see your estimate')) };
    const e = (x) => this._escHtml(x);

    let head, strong, workText;
    if (tenant) {
      // The company's own words, escaped; no workmanship line when it set none.
      const ownW = lines.workmanship || '';
      head = e(label) + ': ' + (ownW ? 'Workmanship Warranty' : 'Warranty');
      strong = ownW ? '<div><strong>Workmanship Warranty</strong></div>' : '';
      workText = ownW ? e(ownW) + '<br>' : '';
    } else {
      // The package's WRITTEN labor years (estimate-config TIER_LABOR_YEARS)
      // plus the NBD Pledge — a promise, never a "lifetime" warranty
      // (Jo, 2026-10-06).
      const yrs = (cfg && cfg.TIER_DISPLAY && cfg.TIER_DISPLAY[tier] && cfg.TIER_DISPLAY[tier].warranty && cfg.TIER_DISPLAY[tier].warranty.workmanshipYears)
        || (cfg && cfg.TIER_LABOR_YEARS && cfg.TIER_LABOR_YEARS[tier])
        || ({ economy: 1, good: 5, better: 10, best: 20, beyond: 20 })[tier] || 0;
      let warrantyText = (cfg && typeof cfg.tierWarrantyText === 'function')
        ? cfg.tierWarrantyText(tier)
        : (tier === 'economy'
          ? '1-year written workmanship (labor) warranty; does not transfer on sale of property; the shingle manufacturer\'s standard limited warranty applies; no system warranty.'
          : (yrs ? yrs + '-year written workmanship (labor) warranty.' : 'Written workmanship (labor) warranty per your package — see your estimate.'));
      // A roof that is not GAF shingles carries no GAF System Plus (tenant-rules.js, 2026-12-22).
      if (TR && typeof TR.gafSystemPlusFits === 'function' && data && (data.gafSystemPlus === false || !TR.gafSystemPlusFits(data.estimateLineItems))) warrantyText = TR.withoutSystemPlus(warrantyText);
      const work = yrs ? (yrs + '-Year Workmanship') : 'Workmanship';
      // A proposal prints Joe's Dec 25 2026 estimate sentence; a contract keeps the Pledge promise.
      const pledge = (opts && opts.estimate) ? 'NBD Pledge: ' + ((cfg && cfg.ESTIMATE_WARRANTY) || 'Written workmanship warranty and the manufacturer material warranty for your package, spelled out clearly in your estimate.')
        : lines.pledge || (cfg && cfg.PLEDGE_PROMISE) || 'NBD Pledge: for as long as you own the home, we\'ll come back and make it right.';
      if (opts && opts.v1) {
        // Clause set v1 (flag docClauseSetV1): WAR-6 is the one definition of the NBD Pledge, so the old broad sentence
        // does not print in this box. The tier, labor and manufacturer lines stay.
        head = label + ': ' + work;
        strong = '<div><strong>' + work + ' Warranty (written, labor)</strong></div>';
        workText = warrantyText + '<br>';
      } else {
        head = label + ': NBD Pledge + ' + work;
        strong = '<div><strong>' + work + ' Warranty (written, labor)</strong></div>';
        workText = e(pledge) + '<br>' + warrantyText + '<br>';
      }
    }

    return `
      <div class="warranty-badge">
        ${head}
      </div>
      <div class="warranty-details">
        ${strong}
        <div style="margin-top: 0.08in;">${workText}${e(lines.manufacturer)}</div>
      </div>
    `;
  },

  /**
   * Workmanship warranty BY JOB TYPE (2026-09-25). A Job Template estimate
   * carries a warrantyKind instead of a tier (NBDCustomerEstimateRows
   * .estimateWarranty), and the doc data builders pass its sentence here as
   * data.workmanshipWarranty. Returns:
   *   null — no job-type warranty on this document: the tier badge above
   *          renders exactly as it always has (roofing, V2, classic, manual);
   *   ''   — this job carries no workmanship warranty (an unticked repair, an
   *          inspection): the Warranty Coverage section is left out entirely
   *          rather than printing a tier's lifetime promise;
   *   text — the sentence to print.
   */
  _jobWarrantyText(data) {
    const t = data && data.workmanshipWarranty;
    return (typeof t === 'string') ? t : null;
  },

  /** The Warranty Coverage body: the job-type sentence, else the tier badge. */
  renderWarrantyFor(data, opts) {
    const text = this._jobWarrantyText(data);
    if (text === null) return this.renderWarrantyBadge(data.warrantyTier, data, opts);
    const years = Number(data.workmanshipWarrantyYears);
    const headline = (Number.isFinite(years) && years > 0)
      ? years + '-Year Workmanship Warranty'
      : 'Workmanship Warranty';
    return `
      <div class="warranty-badge">
        ${headline}
      </div>
      <div class="warranty-details">
        <div><strong>${headline}</strong></div>
        <div style="margin-top: 0.08in;">${this._escHtml(text)}</div>
      </div>
    `;
  },

  // ============================================================================
  // SECTION 5: DOCUMENT TEMPLATE - PROPOSAL/ESTIMATE
  // ============================================================================

  /**
   * Render Proposal/Estimate document
   * @private
   * @param {object} data - Document data
   * @returns {string} Complete HTML document
   */
  renderProposal(data = {}) {
    const cp = data.companyProfile || (window._legal ? window._legal() : (window.NBD_COMPANY_PROFILE_DEFAULTS || {}));
    // Merge with defaults
    const merged = {
      homeownerName: '',
      address: '',
      date: new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }),
      projectDescription: 'Complete roofing system replacement including removal of existing materials, installation of new premium asphalt shingles, underlayment, flashing, and gutters.',
      scopeItems: [
        'Remove existing roofing materials and debris',
        'Install new architectural asphalt shingles',
        'Install premium underlayment and ice/water shield',
        'Install new flashing and ridge vents',
        'Install seamless gutters and downspouts',
        'Final cleanup and debris removal'
      ],
      // No placeholder line items: a roofing proposal must never render
      // fabricated dollar rows that contradict the rep-entered Total Price.
      // generate() synthesizes a single summary line from totalPrice; if none
      // was entered, the itemized table renders empty (the qualitative scope
      // list + TOTAL PROJECT COST still show).
      lineItems: [],
      totalPrice: '',
      warrantyTier: 'better',
      photos: null,
      // Rep-entered "Custom note to homeowner" (DocPreflight key: termsNote).
      // Empty default → the note block is hidden unless the rep typed one.
      termsNote: '',
      ...data
    };

    // Build line items table
    let lineItemsHTML = '<table><thead><tr><th>Item</th><th style="width: 8%;">Qty</th><th style="width: 10%;">Unit</th><th style="width: 12%;">Unit Price</th><th class="price-column" style="width: 12%;">Total</th></tr></thead><tbody>';

    let total = 0;
    const _esc = (s) => String(s == null ? '' : s)
      .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
      .replace(/"/g,'&quot;').replace(/'/g,'&#39;');
    merged.lineItems.forEach(item => {
      const totalAmount = item.total || (item.qty * item.unitPrice);
      total += totalAmount;
      lineItemsHTML += `
        <tr>
          <td>${_esc(item.description)}</td>
          <td style="text-align: center;">${_esc(item.qty)}</td>
          <td style="text-align: center;">${_esc(item.unit)}</td>
          <td class="price-column">$${Number(item.unitPrice||0).toFixed(2)}</td>
          <td class="price-column">$${Number(totalAmount||0).toFixed(2)}</td>
        </tr>
      `;
    });

    lineItemsHTML += `
      <tr class="total-row">
        <td colspan="4" style="text-align: right; padding-right: 0.1in;">TOTAL PROJECT COST${merged.taxNote ? ' BEFORE SALES TAX' : ''}</td>
        <td class="price-column"><span class="total-price">${this._escHtml(this._moneyText(merged.totalPrice))}</span></td>
      </tr>
    </tbody></table>`;
    if (merged.customerLines) {
      lineItemsHTML = this._pickedLinesTable(merged.customerLines, { label: 'TOTAL PROJECT COST' + (merged.taxNote ? ' BEFORE SALES TAX' : ''), html: `<span class="total-price">${this._escHtml(this._moneyText(merged.totalPrice))}</span>` });
    }

    // Build scope list
    let scopeHTML = '<ul class="scope-list">';
    merged.scopeItems.forEach(item => {
      scopeHTML += `<li>${_esc(item)}</li>`;
    });
    scopeHTML += '</ul>';

    // Rep-entered custom note to the homeowner (DocPreflight key: termsNote).
    // Renders above the standard terms when present; hidden when blank so a
    // skipped field never leaves an empty box. Escaped + newlines → <br/>.
    const repNoteHTML = merged.termsNote
      ? `<div style="font-size: 11px; line-height: 1.5; color: #333; margin-bottom: 12px; padding: 8px 10px; background: #f6f6f6; border-left: 3px solid #d35400;">${this._escHtml(merged.termsNote).replace(/\n/g, '<br/>')}</div>`
      : '';

    // Kentucky insurance jobs (SB 153, 2026-09-27): a signable proposal is a
    // contract entry, so it carries the KRS 367.624 notices, the lien clause
    // and the detachable cancellation forms. "Insurance assignments accepted."
    // never prints (the AOB is retired, 2026-09-27); a saved tenant
    // boilerplate that still carries it is stripped.
    const stat = this._statutoryBlocks(Object.assign({}, data, merged), cp);
    if (merged.signLater) stat.forms = stat.cancelPacket = '';   // nothing is signed, so nothing to cancel
    const _J = window.NBDJurisdiction;
    const proposalTerms = _J ? _J.stripAssignmentSentences(cp.paymentTermsProposal) : cp.paymentTermsProposal;
    // CRM-046 follow-up (2026-12-14): the stock validity sentence states its
    // date (_validThroughLabel: the estimate's saved validThrough, else 30
    // days from the estimate's created day, else from this proposal's date).
    // Render-time only: the stored clause
    // and the default stay as they are, a clause the company reworded prints
    // as written, and with no usable date it prints as before.
    const _vtLabel = this._validThroughLabel(merged.validThrough, merged.date, merged.estimateIssuedYmd);
    const liabilityClause = _vtLabel
      ? String(cp.limitationOfLiability == null ? '' : cp.limitationOfLiability)
        .split('This proposal is valid for 30 days from date of issue.').join('This proposal is valid through ' + _vtLabel + '.')
      : cp.limitationOfLiability;

    // Standard terms — all rep-editable via Settings → Company Profile.
    const termsHTML = `
      ${repNoteHTML}
      <div style="font-size: 10px; line-height: 1.4; color: #555;">
        <strong>Payment Terms:</strong> ${(merged.depositPlan && merged.depositPlan.summary) ? this._escHtml(merged.depositPlan.summary) : this._escClause(proposalTerms)}${merged.taxNote ? ' ' + this._escHtml(merged.taxNote) : ''}
        <br/><br/>
        <strong>Change Orders:</strong> ${this._escClause(cp.changeOrderClauseShort)}
        <br/><br/>
        <strong>Cancellation Rights:</strong> ${this._escClause(cp.cancellationProposalShort)}
        <br/><br/>
        <strong>Warranty Disclaimer:</strong> ${this._escClause(cp.materialsWarrantyDisclaimer)}
        <br/><br/>
        <strong>Limitation of Liability:</strong> ${this._escClause(liabilityClause)}
        ${stat.lien ? `<br/><br/><strong>Mechanic's Liens:</strong> ${this._escHtml(stat.lien)}` : ''}
      </div>
    `;

    const html = `
      <!DOCTYPE html>
      <html lang="en">
      <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>${this._docTitleCompany()} - Proposal</title>
        ${this.getSharedCSS()}
        ${stat.css}
      </head>
      <body>
        <div class="print-button-container">
          <button class="print-button" data-dg-action="print">Print / Save as PDF</button>
        </div>

        <div class="document-container">
          ${this.renderHeader(merged)}

          <div class="document-title">Roofing Proposal</div>

          <div class="document-subtitle">
            <div><strong>Prepared for:</strong> ${this._escHtml(merged.homeownerName)}</div>
            <div><strong>Property:</strong> ${this._escHtml(merged.address)}</div>
            <div><strong>Date:</strong> ${merged.date}</div>
          </div>

          <div class="document-content">
            <!-- EXECUTIVE SUMMARY -->
            <div class="section">
              <div class="section-title">Executive Summary</div>
              <div class="summary-text">
                ${this._escHtml(merged.projectDescription)}
              </div>
            </div>

            <!-- SCOPE OF WORK -->
            <div class="section">
              <div class="section-title">Scope of Work</div>
              ${scopeHTML}
            </div>

            <!-- PRICING -->
            <div class="section">
              <div class="section-title">Pricing</div>
              ${lineItemsHTML}
            </div>

            ${this._jobWarrantyText(merged) === '' ? '' : `<!-- WARRANTY -->
            <div class="section">
              <div class="section-title">Warranty Coverage</div>
              ${this.renderWarrantyFor(merged, { estimate: true })}
            </div>`}

            <!-- PHOTOS (left out when none was picked) -->
            ${(() => { const g = this.renderPhotoGrid(merged.photos, 2); return g ? `<div class="section">
              <div class="section-title">Site Documentation</div>
              ${g}
            </div>` : ''; })()}

            <!-- TERMS & CONDITIONS -->
            <div class="section">
              <div class="section-title">Terms & Conditions</div>
              ${termsHTML}
            </div>

            ${stat.notices ? `<!-- KRS 367.624(3) NOTICES — before the signature block -->
            <div class="section">
              <div class="section-title">Important Notices</div>
              ${stat.notices}
            </div>` : ''}

            ${merged.signLater ? `<div class="section">${this._escHtml(merged.signLater)}</div>` : `<!-- ACCEPTANCE -->
            <div class="section">
              <div class="section-title">Acceptance</div>
              ${stat.ftcStatement}
              ${this.renderSignatureBlock(
                (Array.isArray(data.signers) && data.signers.length)
                  ? data.signers
                  : ['Homeowner', this._repSignerLabel()]
              )}
            </div>`}
            ${stat.forms}
            ${stat.cancelPacket}
          </div>

          ${this.affiliateRow ? this.affiliateRow() : ''}
          ${this.renderFooter({ legalName: true })}
        </div>
      </body>
      </html>
    `;

    return this.mergeFields(html, merged);
  },

  // ============================================================================
  // SECTION 6: DOCUMENT TEMPLATE - ROOFING CONTRACT
  // ============================================================================

  /**
   * Render Roofing Contract document
   * @private
   * @param {object} data - Document data
   * @returns {string} Complete HTML document
   */
  renderContract(data = {}) {
    const cp = data.companyProfile || (window._legal ? window._legal() : (window.NBD_COMPANY_PROFILE_DEFAULTS || {}));
    const merged = {
      homeownerName: '',
      homeownerAddress: '',
      contractorName: this._resolveCompany().name,
      contractorPhone: this._resolveCompany().phone,
      contractPrice: '',
      startDate: 'Upon contract execution',
      estimatedCompletion: '5-7 business days',
      projectDescription: 'Complete roofing system replacement including removal of existing materials, installation of new premium asphalt shingles, underlayment, flashing, and gutters.',
      warrantyTier: 'better',
      paymentSchedule: cp.paymentTermsContract,
      isInsuranceJob: false,
      ...data
    };
    // The contract form supplies `contractPrice`, but the template uses the
    // {{totalPrice}} token — thread it through so a binding contract shows the
    // rep-entered price, never the $0.00 mergeFields placeholder.
    merged.totalPrice = this._moneyText(merged.contractPrice || merged.totalPrice || data.total || '');
    merged.startDate = this._longDateText(merged.startDate);
    merged.estimatedCompletion = this._longDateText(merged.estimatedCompletion);

    // Itemized scope & pricing: the contract collects line items (required in the
    // pre-flight modal) — render them so the binding contract states exactly what
    // it covers, not just a lump-sum price. Built directly (not via {{token}}) so
    // values are _escHtml-escaped here; hidden when the rep entered no items.
    let lineItemsTableHTML = '';
    if (merged.customerLines) {
      lineItemsTableHTML = `
              <div class="section">
                <strong>${merged.customerLines.amounts ? 'Itemized Scope &amp; Pricing:' : 'Itemized Scope:'}</strong>
                ${this._pickedLinesTable(merged.customerLines, null)}
              </div>`;
    } else if (Array.isArray(merged.lineItems) && merged.lineItems.length) {
      const _money = (n) => '$' + (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      const rows = merged.lineItems.map((it) => {
        const unitPrice = (it.unitPrice != null ? it.unitPrice : (it.rate != null ? it.rate : it.price)) || 0;
        const total = (it.total != null ? it.total : (Number(it.qty) || 0) * unitPrice) || 0;
        return `<tr>
          <td>${this._escHtml(this._noTok(it.description || it.item))}</td>
          <td style="text-align:center;">${this._escHtml(it.qty != null ? it.qty : '')}</td>
          <td style="text-align:center;">${this._escHtml(this._noTok(it.unit || ''))}</td>
          <td style="text-align:right;">${_money(unitPrice)}</td>
          <td style="text-align:right;">${_money(total)}</td>
        </tr>`;
      }).join('');
      lineItemsTableHTML = `
              <div style="margin: 0.1in 0; margin-top: 0.12in;">
                <strong>Itemized Scope &amp; Pricing:</strong>
                <table style="width:100%;border-collapse:collapse;margin-top:0.06in;font-size:10px;">
                  <thead><tr style="border-bottom:1px solid #ccc;">
                    <th style="text-align:left;">Description</th><th>Qty</th><th>Unit</th>
                    <th style="text-align:right;">Unit Price</th><th style="text-align:right;">Total</th>
                  </tr></thead>
                  <tbody>${rows}</tbody>
                </table>
              </div>`;
    }

    const roofDetailRows = this._roofDetailRows(data), roofColorLine = this._roofColorLine(data);
    const roofDetailsHTML = roofDetailRows.length ? `
              <div style="margin: 0.1in 0; margin-top: 0.12in;">
                <strong>Roof Details:</strong><br/>
                ${roofDetailRows.map((l) => this._escHtml(this._noTok(l.label + ': ' + l.text))).join('<br/>')}${roofColorLine ? '<br/>' + this._escHtml(roofColorLine) : ''}
              </div>` : '';

    // Kentucky SB 153 (2026-09-27). For a Kentucky insurance job — or an
    // insurance job whose state is unknown (fail closed) — the contract
    // carries the contractor's mailing address (KRS 367.624(1)), the two
    // (3)(a)/(3)(b) notices in bold >= 10pt before the signatures, the lien
    // undertaking (367.628(2)(g)) and the detachable NOTICE OF CANCELLATION
    // in duplicate on its own page after them (367.624(4)).
    // The "Insurance Assignment" clause is gone in every state (Jo,
    // 2026-09-27). Every contract prints the plain Payment clause instead
    // (ky-insurance-law.js PAYMENT_CLAUSE) — no assignment, no direction to
    // pay, no co-payee language anywhere.
    const stat = this._statutoryBlocks(Object.assign({}, data, merged), cp);
    const _J = window.NBDJurisdiction;
    const savedMethods = _J ? _J.stripAssignmentSentences(cp.paymentMethodsNoCash) : cp.paymentMethodsNoCash;
    // No card fee on a Kentucky insurance job (card-fee.js isKyInsurance), so its contract never quotes one.
    const paymentMethodsText = (stat.j && stat.j.kyInsurance) ? this._withoutCardFee(savedMethods) : savedMethods;
    // Clause set v1 (flag docClauseSetV1, default off): null when off, and every slot below prints the original markup.
    const v1 = this._clauseV1On() ? this._clauseSetV1(data, merged, cp, stat) : null;
    this._lastClauseSet = v1 ? { refs: v1.refs, missing: v1.missing, variant: v1.variant } : null;

    const contractHTML = `
      <!DOCTYPE html>
      <html lang="en">
      <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>${this._docTitleCompany()} - Roofing Contract</title>
        ${this.getSharedCSS()}
        ${stat.css}${v1 ? v1.css : ''}
      </head>
      <body>
        <div class="print-button-container">
          <button class="print-button" data-dg-action="print">Print / Save as PDF</button>
        </div>

        <div class="document-container">
          ${this.renderHeader(merged)}

          <div class="document-title">Roofing Contract</div>

          <div class="document-content" style="font-size: 10px; line-height: 1.5;">
            <!-- PARTIES -->${v1 ? v1.partyHtml : ''}
            <div class="section">
              <div class="section-title">Parties to Agreement</div>
              <div style="margin: 0.1in 0;">
                <strong>Contractor:</strong> ${v1 ? this._escHtml(v1.party.nameLine) : merged.contractorName}<br/>
                ${stat.partiesExtra}<strong>Phone:</strong> ${merged.contractorPhone}<br/>
                <strong>Email:</strong> ${this._resolveCompany().email}
              </div>
              <div style="margin: 0.1in 0; margin-top: 0.15in;">
                <strong>Homeowner:</strong> {{homeownerName}}<br/>
                <strong>Property Address:</strong> {{address}}<br/>
                <strong>Phone:</strong> {{phone}}<br/>
                <strong>Email:</strong> {{email}}
              </div>
            </div>

            <!-- PROJECT DETAILS -->
            <div class="section">
              <div class="section-title">Project Details</div>
              <div style="margin: 0.1in 0;">
                <strong>Description of Work:</strong><br/>
                {{projectDescription}}
              </div>
              ${lineItemsTableHTML}${roofDetailsHTML}
              <div style="margin: 0.1in 0; margin-top: 0.08in;">
                <strong>Contract Price:</strong> {{totalPrice}}<br/>
                <strong>Start Date:</strong> {{startDate}}<br/>
                <strong>Estimated Completion:</strong> {{estimatedCompletion}}
              </div>
            </div>

            <!-- PAYMENT TERMS -->
            <div class="section">
              <div class="section-title">Payment Schedule & Terms</div>
              <div style="margin: 0.1in 0;">
                {{paymentSchedule}}
              </div>
              ${v1 ? v1.terms : `<div style="margin: 0.1in 0; margin-top: 0.08in; font-size: 9px;">
                ${this._escClause(paymentMethodsText)}
              </div>`}
            </div>

            ${this._jobWarrantyText(merged) === '' ? '' : `<!-- WARRANTY -->
            <div class="section">
              <div class="section-title">Warranty Coverage</div>
              ${this.renderWarrantyFor(merged, v1 ? { v1: true } : undefined)}
            </div>`}

            ${v1 ? v1.slotChange : `<!-- CHANGE ORDERS -->
            <div class="section">
              <div class="section-title">Change Orders & Scope Modifications</div>
              <div style="margin: 0.1in 0; font-size: 9px;">
                ${this._escClause(cp.changeOrderClause)}
              </div>
            </div>`}

            ${v1 ? '' : `<!-- CANCELLATION CLAUSE -->
            <div class="section">
              <div class="section-title">Cancellation & Rescission Rights</div>
              <div style="margin: 0.1in 0; font-size: 9px;">
                ${this._escClause(cp.cancellationContractClause)}
              </div>
            </div>`}

            ${v1 ? v1.slotDispute : `<!-- DISPUTE RESOLUTION -->
            <div class="section">
              <div class="section-title">Dispute Resolution</div>
              <div style="margin: 0.1in 0; font-size: 9px;">
                ${this._escClause(cp.disputeResolutionClause)}
              </div>
            </div>`}

            ${stat.paymentClause ? `<!-- PAYMENT (every contract; ky-insurance-law.js PAYMENT_CLAUSE) -->
            <div class="section">
              <div class="section-title">Payment</div>
              <div style="margin: 0.1in 0; font-size: 10px;">
                ${this._escHtml(stat.paymentClause)}
              </div>
            </div>` : ''}

            ${v1 ? v1.slotInsAndLiens : (stat.lien ? `<!-- MECHANIC'S LIENS — KRS 367.628(2)(g) -->
            <div class="section">
              <div class="section-title">Mechanic's Liens</div>
              <div style="margin: 0.1in 0; font-size: 10px;">
                ${this._escHtml(stat.lien)}
              </div>
            </div>` : '')}

            ${v1 ? '' : `<!-- ENTIRE AGREEMENT -->
            <div class="section">
              <div class="section-title">Entire Agreement</div>
              <div style="margin: 0.1in 0; font-size: 9px;">
                ${this._escClause(cp.entireAgreementClause)}
              </div>
            </div>`}

            ${stat.notices ? `<!-- KRS 367.624(3) NOTICES — before the signature block -->
            <div class="section">
              <div class="section-title">Important Notices</div>
              ${stat.notices}
            </div>` : ''}

            <!-- SIGNATURES -->
            <div class="section">
              <div class="section-title">Contract Execution</div>
              ${stat.ftcStatement}
              <div style="margin-top: 0.15in;">
                ${this.renderSignatureBlock(v1
                  ? v1.signers((Array.isArray(data.signers) && data.signers.length) ? data.signers : ['Homeowner', this._contractorSignerLabel()])
                  : ((Array.isArray(data.signers) && data.signers.length)
                    ? data.signers
                    : ['Homeowner', this._contractorSignerLabel()]),
                  v1 ? { v1party: v1.party } : undefined
                )}
              </div>
            </div>
            ${stat.forms}
            ${stat.cancelPacket}
          </div>

          ${this.affiliateRow ? this.affiliateRow() : ''}
          ${this.renderFooter()}
        </div>
      </body>
      </html>
    `;

    return this.mergeFields(contractHTML, merged);
  },

  // ============================================================================
  // SECTION 7: DOCUMENT TEMPLATE - INSPECTION REPORT (HOMEOWNER)
  // ============================================================================

  /**
   * Render Inspection Report - Homeowner Version
   * @private
   * @param {object} data - Document data
   * @returns {string} Complete HTML document
   */
  renderInspectionHomeowner(data = {}) {
    const merged = {
      homeownerName: '',
      address: '',
      inspectionDate: new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }),
      // Nobody is called an inspector on this paper (2026-12-29): a roofing
      // contractor checks a roof, a licensed home inspector does a home
      // inspection. The signature line names the company's own signer.
      inspectorName: '',
      // No fabricated assessments/grades/prices: this report renders ONLY what the
      // inspector entered in the pre-flight modal (overallDescription, roof &
      // gutter notes, recommendations note, photos). Blank defaults so a field the
      // rep left empty prints empty, never an invented condition or dollar figure.
      overallDescription: '',
      roofCondition: '',
      gutterCondition: '',
      roofAge: '',
      roofType: '',
      squareFootage: '',
      recommendations: [],
      recommendationsNote: '',
      photos: null,
      ...data
    };

    const urgencyClass = (urgency) => {
      if (urgency === 'Immediate Attention') return 'urgency-immediate';
      if (urgency === 'Monitor') return 'urgency-monitor';
      return 'urgency-good';
    };

    // Recommendations: prefer a structured array if a caller supplies one;
    // otherwise render the rep's free-text recommendations note; otherwise a
    // neutral line. Never the old hardcoded $11,500 / $1,200 / $800 / $300 table.
    let recommendationsHTML;
    if (Array.isArray(merged.recommendations) && merged.recommendations.length) {
      recommendationsHTML = '<table><thead><tr><th>Recommended Repair</th><th>Urgency</th><th style="width: 15%;">Est. Cost</th></tr></thead><tbody>';
      merged.recommendations.forEach(rec => {
        recommendationsHTML += `
        <tr>
          <td>${this._escHtml(rec.item)}</td>
          <td><span class="${urgencyClass(rec.urgency)}">${this._escHtml(rec.urgency)}</span></td>
          <td class="price-column">${this._escHtml(rec.price)}</td>
        </tr>`;
      });
      recommendationsHTML += '</tbody></table>';
    } else if (merged.recommendationsNote) {
      recommendationsHTML = `<div class="summary-text">${this._escHtml(merged.recommendationsNote)}</div>`;
    } else {
      recommendationsHTML = '<div class="summary-text" style="color:#888;">No specific repairs were noted during this roof check.</div>';
    }

    const inspectionHTML = `
      <!DOCTYPE html>
      <html lang="en">
      <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>${this._docTitleCompany()} - Roof Condition Report</title>
        ${this.getSharedCSS()}
      </head>
      <body>
        <div class="print-button-container">
          <button class="print-button" data-dg-action="print">Print / Save as PDF</button>
        </div>

        <div class="document-container">
          ${this.renderHeader(merged)}

          <div class="document-title">Roof Condition Report</div>

          <div class="document-subtitle">
            <div><strong>Property:</strong> {{address}}</div>
            <div><strong>Homeowner:</strong> {{homeownerName}}</div>
            <div><strong>Date checked:</strong> {{inspectionDate}}</div>
            ${merged.roofType ? `<div><strong>Roof Type:</strong> {{roofType}}</div>` : ''}
            ${merged.roofAge ? `<div><strong>Roof Age:</strong> {{roofAge}} years</div>` : ''}
            ${merged.squareFootage ? `<div><strong>Square Footage:</strong> {{squareFootage}} sq ft</div>` : ''}
          </div>

          <div class="document-content" style="font-size: 10px;">
            <!-- OVERALL CONDITION -->
            ${merged.overallDescription ? `<div class="section">
              <div class="section-title">Overall Condition</div>
              <div class="summary-text">
                {{overallDescription}}
              </div>
            </div>` : ''}

            <!-- ROOF CONDITION -->
            ${merged.roofCondition ? `<div class="section">
              <div class="section-title">Roof Assessment</div>
              <div class="summary-text">
                {{roofCondition}}
              </div>
            </div>` : ''}

            <!-- GUTTERS & DRAINAGE -->
            ${merged.gutterCondition ? `<div class="section">
              <div class="section-title">Gutters & Drainage</div>
              <div class="summary-text">
                {{gutterCondition}}
              </div>
            </div>` : ''}

            <!-- INSPECTION PHOTOS -->
            ${this.renderPhotoGrid(this._docPhotos(merged), 2)}

            <!-- RECOMMENDATIONS -->
            <div class="section">
              <div class="section-title">Recommended Repairs</div>
              ${recommendationsHTML}
            </div>

            <p><small>This report was prepared by a roofing contractor and covers only what could be seen on the day we checked the roof. It is not a home inspection, a warranty or a guarantee.</small></p>

            <!-- NEXT STEPS -->
            <div class="section" style="background-color: ${this._resolveCompany().colors.lightGray}; border-left: 3px solid ${this._resolveCompany().colors.primary}; padding: 0.15in;">
              <div class="section-title">Next Steps</div>
              <div style="margin-top: 0.1in; font-weight: bold; color: ${this._resolveCompany().colors.primary};">
                ${this._resolveCompany().phone} | ${this._resolveCompany().email}
              </div>
            </div>

            <!-- WHO CHECKED THE ROOF -->
            <div class="section">
              <div class="section-title">Signatures</div>
              ${merged.inspectorName ? `<p>Checked by: ${this._escHtml(merged.inspectorName)}</p>` : ''}
              ${this.renderSignatureBlock(
                (Array.isArray(data.signers) && data.signers.length)
                  ? data.signers
                  : ['Authorized NBD Representative']
              )}
            </div>
          </div>

          ${this.affiliateRow ? this.affiliateRow() : ''}
          ${this.renderFooter()}
        </div>
      </body>
      </html>
    `;

    return this.mergeFields(inspectionHTML, merged);
  },

  // ============================================================================
  // SECTION 8: DOCUMENT TEMPLATE - INSPECTION REPORT (INSURANCE)
  // ============================================================================

  /**
   * Render Inspection Report - Insurance Version
   * @private
   * @param {object} data - Document data
   * @returns {string} Complete HTML document
   */
  renderInspectionInsurance(data = {}) {
    const cp = data.companyProfile || (window._legal ? window._legal() : (window.NBD_COMPANY_PROFILE_DEFAULTS || {}));
    const merged = {
      claimantName: '',
      // Blank claim defaults — an insurance document must never print a fabricated
      // claim number / date of loss / damage type / damage findings. Render only
      // what the assessor entered in the pre-flight modal.
      claimNumber: '',
      dateOfLoss: '',
      propertyAddress: '',
      inspectionDate: new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }),
      inspectorName: '',
      damageType: '',
      damageNotes: '',
      scopeItems: [],
      estimatedRepairCost: '',
      photos: null,
      // Lead-level override wins; otherwise fall back to the shop-wide
      // company profile.
      codeCycle: data.codeCycle || cp.codeCycle,
      codeJurisdiction: data.codeJurisdiction || cp.codeJurisdiction,
      ...data
    };
    // Re-resolve after spread, in case `data` carried explicit null/empty.
    merged.codeCycle = data.codeCycle || cp.codeCycle;
    merged.codeJurisdiction = data.codeJurisdiction || cp.codeJurisdiction;
    // Grok QA 2026-12-20: no form field is named claimantName and the cost the
    // rep types is estimatedRepairCost, so the report printed a blank claimant
    // and $0.00. The homeowner is the claimant; the typed cost is the cost.
    if (!merged.claimantName) merged.claimantName = merged.homeownerName || '';
    const _repairCostText = this._moneyText(merged.estimatedRepairCost || merged.totalPrice || '');
    // This paper goes to the insurer, so the assessor's own words pass the
    // claim-wording filter first (2026-12-29). No filter, no paper.
    const _claimText = (text, field) => {
      const s = String(text == null ? '' : text);
      if (!s.trim()) return s;
      const CW = window.NBDClaimWording;
      if (!CW || typeof CW.cleanPaperText !== 'function') throw new Error('Claim-wording filter not loaded; claim paper not generated');
      return CW.cleanPaperText(s, field);
    };
    merged.damageType = _claimText(merged.damageType, 'the damage type');
    merged.damageNotes = _claimText(merged.damageNotes, 'the damage notes');

    // Restoration scope — render the assessor's scope items (array or newline
    // text); never the old hardcoded 7-item list.
    const _scopeArr = Array.isArray(merged.scopeItems)
      ? merged.scopeItems
      : (merged.scopeItems ? String(merged.scopeItems).split(/\r?\n/) : []);
    const scopeListHTML = _scopeArr.map(s => _claimText(s, 'the scope').trim()).filter(Boolean)
      .map(s => `<li>${this._escHtml(s)}</li>`).join('')
      || '<li style="color:#888;">Restoration scope to be determined.</li>';
    // Real damage photos the assessor selected (never the 6 empty placeholders).
    const _insPhotos = this._docPhotos(merged);

    const insuranceHTML = `
      <!DOCTYPE html>
      <html lang="en">
      <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>${this._docTitleCompany()} - Roof Condition Report</title>
        ${this.getSharedCSS()}
      </head>
      <body>
        <div class="print-button-container">
          <button class="print-button" data-dg-action="print">Print / Save as PDF</button>
        </div>

        <div class="document-container">
          ${this.renderHeader(merged)}

          <div class="document-title">Roof Condition Report</div>

          <div class="document-subtitle">
            <div><strong>Claim Number:</strong> {{claimNumber}}</div>
            <div><strong>Date of Loss:</strong> {{dateOfLoss}}</div>
          </div>

          <div class="document-content" style="font-size: 10px; line-height: 1.4;">
            <!-- CLAIMANT INFO -->
            <div class="section">
              <div class="section-title">Claimant & Property Information</div>
              <div style="margin: 0.1in 0;">
                <strong>Claimant Name:</strong> {{claimantName}}<br/>
                <strong>Property Address:</strong> {{address}}<br/>
                <strong>Claim Number:</strong> {{claimNumber}}<br/>
                <strong>Date checked:</strong> {{inspectionDate}}
              </div>
            </div>

            <!-- DAMAGE ASSESSMENT -->
            <div class="section">
              <div class="section-title">Conditions Observed</div>
              <div style="margin: 0.1in 0;">
                ${merged.damageType ? `<strong>Reported condition:</strong> {{damageType}}<br/>` : ''}
                <strong>Estimated Repair Cost:</strong> ${this._escHtml(_repairCostText)}
              </div>
              ${merged.damageNotes ? `<div class="summary-text" style="margin-top: 0.1in;">
                {{damageNotes}}
              </div>` : ''}
            </div>

            <!-- PHOTO EVIDENCE -->
            ${(() => { const g = this.renderPhotoGrid(_insPhotos, 3); return g ? `<div class="section">
              <div class="section-title">Photographic Evidence</div>
              ${g}
            </div>` : ''; })()}

            <!-- SCOPE OF RESTORATION -->
            <div class="section">
              <div class="section-title">Recommended Restoration Scope</div>
              <ul class="scope-list">
                ${scopeListHTML}
              </ul>
            </div>

            <!-- CODE COMPLIANCE -->
            <div class="section">
              <div class="section-title">Code Compliance & Standards</div>
              <div style="font-size: 9px; line-height: 1.4;">
                <strong>Current Code Requirements:</strong> All repairs performed in accordance with ${merged.codeCycle} and ${merged.codeJurisdiction}. Work complies with manufacturer specifications and NRCA guidelines.
              </div>
            </div>

            <!-- CONTRACTOR STATEMENT -->
            <div class="section">
              <div class="section-title">Contractor Statement</div>
              <div style="font-size: 9px; margin: 0.1in 0;">
                This report records what the roofing contractor observed during its roof check and its proposed repairs, measurements and cost estimates. These are the contractor's observations and estimates only. This report is not an insurance determination. The insurer decides coverage and the outcome of any claim.
              </div>
              ${merged.inspectorName ? `<p>Checked by: ${this._escHtml(merged.inspectorName)}</p>` : ''}
              ${this.renderSignatureBlock(['Authorized NBD Representative'])}
            </div>${this._signEaseOn() ? `
            <!-- HOMEOWNER RELEASE (flag docClauseSetV1) -->
            <div class="section" data-nbd-auth="release">
              <div class="section-title">Homeowner release</div>
              <style>.nbd-release-text{font-size:9px;margin:0.1in 0;}</style>
              <div class="nbd-release-text">
                ${/* DRAFTER WORDING: attorney to confirm. Neutral: permission to send the report, nothing about coverage, outcome or payment. */''}I authorize ${this._escHtml(this._resolveCompany().name || '')} to send a copy of this inspection report to my insurance company.
              </div>
              ${this.renderSignatureBlock((Array.isArray(data.signers) && data.signers.length) ? data.signers : ['Homeowner release'])}
            </div><!--end-auth-->` : ''}
          </div>

          ${this.renderFooter({ legalName: true })}
        </div>
      </body>
      </html>
    `;

    return this.mergeFields(insuranceHTML, merged);
  },

  // ============================================================================
  // SECTION 9: FILL FORM MODAL
  // ============================================================================

  /**
   * Render and display fill form modal
   * @param {string} documentType - Type of document
   */
  // ═══════════════════════════════════════════════════════════
  // GENERIC DOCUMENT TEMPLATE
  // Professional branded document for any type that doesn't have
  // a dedicated custom render function yet. Covers invoice,
  // warranty, scope of work, change order, etc. Produces a clean
  // printable page with NBD branding, merged field data, and
  // signature blocks.
  // ═══════════════════════════════════════════════════════════
  renderGenericDoc(data = {}) {
    const type = data._documentType || 'document';
    const typeName = this.DOCUMENT_TYPES[type]?.name || this.LEGACY_DOCUMENT_TYPES[type]?.name || type.replace(/_/g, ' ');
    const d = { ...data };
    const name = d.homeownerName || d.customerName || '';
    const addr = d.address || '';
    const date = d.date || new Date().toLocaleDateString('en-US', { year:'numeric', month:'long', day:'numeric' });
    const phone = d.phone || '';
    const email = d.email || '';
    const desc = d.projectDescription || d.scopeSummary || d.workDescription || d.notes || '';
    const price = d.totalPrice || d.totalAmount || d.contractPrice || '';

    // TENANCY: this generic/fallback renderer used to hardcode NBD's palette,
    // so ANY tenant whose document fell through to it got NBD-coloured chrome.
    // The registered render* methods in document-generator-templates.js have
    // been tenant-aware since Phase B; this one was missed because no test
    // exercises it. Resolve from the active brand, exactly like they do, and
    // fall back to the NBD base only when a token is genuinely absent.
    const _gc = this._resolveCompany();
    const _gcol = (_gc && _gc.colors) || {};
    const _P = _gcol.primary   || '#1A3057';  // navy — headings, labels
    const _A = _gcol.accent    || '#BD5728';  // accent — rules, badges
    const _INK = _gcol.ink     || '#14181F';  // body copy
    const _G = _gcol.grey      || '#4C4C4D';  // captions, meta
    const _RL = _gcol.rule     || '#DFE2E7';  // hairlines
    const _WSH = _gcol.wash    || '#F6F7F8';  // panel fill

    // Collect all non-empty fields into a data table
    const skipFields = new Set(['_documentType','date','companyName','companyPhone','companyEmail','companyWebsite','companyTagline']);
    // CRM audit 2026-11-06 (ED-F13): internal fields are not customer paper —
    // _-prefixed keys, record ids (leadId, userId, companyId, …Id), uid and
    // anything named internal.
    const _internalKey = (k) => /^_/.test(k) || /Id$/.test(k) || /^(uid|id)$/i.test(k) || /internal/i.test(k);
    const fieldRows = Object.entries(d)
      .filter(([k,v]) => v && !skipFields.has(k) && !_internalKey(k) && typeof v === 'string' && v.trim())
      .map(([k,v]) => {
        const label = k.replace(/([A-Z])/g, ' $1').replace(/^./, s => s.toUpperCase()).replace(/_/g, ' ');
        return `<tr><td style="padding:8px 12px;font-weight:600;color:${_P};white-space:nowrap;width:180px;border-bottom:1px solid #f0f0f0;">${this._escHtml(label)}</td><td style="padding:8px 12px;border-bottom:1px solid #f0f0f0;">${this._escHtml(String(v).substring(0, 500))}</td></tr>`;
      }).join('');

    const c = this._resolveCompany();
    return `<!DOCTYPE html><html><head><meta charset="UTF-8"><title>${this._escHtml(typeName)} — ${this._escHtml(name || (c && c.name) || 'Document')}</title>
<link href="https://fonts.googleapis.com/css2?family=Montserrat:wght@600;700;800&family=Lato:wght@400;700&display=swap" rel="stylesheet">
<style>
/* NBD DOCUMENT STANDARD (locked 2026-09-07). This generic/server document
   chrome used to be a SECOND visual language — Barlow Condensed over Barlow,
   with the retired palette hardcoded — so a document that fell through to this
   renderer came out looking nothing like the 26 registered types. It now
   matches printCSS() in document-generator-templates.js.
   Every font-family carries a fallback STACK on purpose: neither Montserrat
   nor Lato is a system font, and if the webfont link above is unreachable
   (offline, print, a locked-down network) a bare family name silently renders
   as Times. The stack is what makes the CDN link an enhancement, not a
   dependency. */
*{margin:0;padding:0;box-sizing:border-box;}
body{font-family:'Lato','Segoe UI',Helvetica,Arial,sans-serif;padding:36px;max-width:860px;margin:0 auto;color:${_INK};line-height:1.55;}
.hdr{display:flex;justify-content:space-between;align-items:flex-start;padding-bottom:20px;border-bottom:3px solid ${_A};margin-bottom:26px;}
.brand-row{display:flex;align-items:center;gap:12px;}
/* Width-only; height derives from the 1.5:1 source so the white card hugs the artwork. */
.brand-logo{display:block;width:140px;height:auto;background:#fff;border-radius:6px;padding:4px 8px;box-sizing:border-box;}
.brand{font-family:'Montserrat','Segoe UI',Helvetica,Arial,sans-serif;font-size:18px;font-weight:800;text-transform:uppercase;color:${_P};line-height:1.1;}
.badge{font-size:9px;font-weight:700;letter-spacing:.18em;text-transform:uppercase;color:${_A};border:1px solid ${_A};padding:2px 9px;border-radius:2px;display:inline-block;margin-top:5px;}
.doc-type{font-family:'Montserrat','Segoe UI',Helvetica,Arial,sans-serif;font-size:28px;font-weight:800;text-transform:uppercase;color:${_P};text-align:right;}
.doc-date{font-size:12px;color:${_G};text-align:right;margin-top:4px;}
h2{font-family:'Montserrat','Segoe UI',Helvetica,Arial,sans-serif;font-size:14px;font-weight:700;text-transform:uppercase;letter-spacing:.15em;color:${_P};margin:24px 0 12px;padding-bottom:4px;border-bottom:1px solid ${_RL};}
table{width:100%;border-collapse:collapse;margin-bottom:16px;}
.desc{background:${_WSH};border-left:4px solid ${_A};padding:16px 20px;margin:16px 0;font-size:14px;line-height:1.6;border-radius:0 6px 6px 0;}
.sig-block{display:grid;grid-template-columns:1fr 1fr;gap:40px;margin-top:40px;padding-top:20px;border-top:2px solid ${_RL};}
.sig-line{border-top:1px solid ${_P};padding-top:6px;font-size:11px;color:${_G};margin-top:50px;}
.footer{margin-top:40px;padding-top:16px;border-top:1px solid ${_RL};display:flex;justify-content:space-between;font-size:10px;color:${_G};}
@media print{body{padding:20px;}@page{margin:1.5cm;size:letter;}}
</style></head><body>
<div class="hdr">
  <div>
    <div class="brand-row">${this._logoSrc() ? `<img class="brand-logo" src="${this._logoSrc()}" alt="${this._escHtml(this._resolveCompany().name)}"/>` : ''}<div class="brand">${this._escHtml(this._resolveCompany().name)}</div></div>
    <div class="badge">${typeName}</div>
  </div>
  <div><div class="doc-type">${typeName}</div><div class="doc-date">${date}</div></div>
</div>
${name || addr ? `<h2>Customer Information</h2>
<table>
  ${name ? '<tr><td style="padding:8px 12px;font-weight:600;color:#1A3057;width:180px;border-bottom:1px solid #f0f0f0;">Homeowner</td><td style="padding:8px 12px;border-bottom:1px solid #f0f0f0;">' + this._escHtml(name) + '</td></tr>' : ''}
  ${addr ? '<tr><td style="padding:8px 12px;font-weight:600;color:#1A3057;width:180px;border-bottom:1px solid #f0f0f0;">Address</td><td style="padding:8px 12px;border-bottom:1px solid #f0f0f0;">' + this._escHtml(addr) + '</td></tr>' : ''}
  ${phone ? '<tr><td style="padding:8px 12px;font-weight:600;color:#1A3057;width:180px;border-bottom:1px solid #f0f0f0;">Phone</td><td style="padding:8px 12px;border-bottom:1px solid #f0f0f0;">' + this._escHtml(phone) + '</td></tr>' : ''}
  ${email ? '<tr><td style="padding:8px 12px;font-weight:600;color:#1A3057;width:180px;border-bottom:1px solid #f0f0f0;">Email</td><td style="padding:8px 12px;border-bottom:1px solid #f0f0f0;">' + this._escHtml(email) + '</td></tr>' : ''}
</table>` : ''}
${fieldRows ? '<h2>Details</h2><table>' + fieldRows + '</table>' : ''}
${desc ? '<h2>Description</h2><div class="desc">' + this._escHtml(desc) + '</div>' : ''}
${price ? '<div style="text-align:right;margin:24px 0;"><span style="font-size:12px;color:#666;">Total:</span> <span style="font-family:\'Barlow Condensed\',sans-serif;font-size:32px;font-weight:800;color:var(--orange,#bd5728);">' + (String(price).startsWith('$') ? price : '$' + price) + '</span></div>' : ''}
<div class="footer"><span>${[c.name, c.phone, c.website].filter(Boolean).map((x) => this._escHtml(x)).join(' · ')}</span></div>
</body></html>`;
  },

  // ═══════════════════════════════════════════════════════════
  // CUSTOMER REPORT TEMPLATE
  // Multi-section, multi-page-friendly project summary for the
  // "Export PDF" button on a customer's portal page. Unlike the
  // single-page contract/invoice templates, this report grows
  // vertically and paginates naturally on print — long activity
  // histories no longer get truncated.
  // ═══════════════════════════════════════════════════════════
  renderCustomerReport(data = {}) {
    const cp = data.companyProfile || (window._legal ? window._legal() : (window.NBD_COMPANY_PROFILE_DEFAULTS || {}));
    const C = this._resolveCompany();
    const L = this._letterhead(data); // every field but the address comes back escaped
    const esc = (s) => String(s == null ? '' : s)
      .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
      .replace(/"/g,'&quot;').replace(/'/g,'&#39;');
    const toDate = (d) => {
      if (!d) return null;
      // A bare 'YYYY-MM-DD' (scheduledDate) is a local calendar day. new Date()
      // would read it as UTC midnight — the evening before, in Eastern time.
      const ymd = typeof d === 'string' && /^(\d{4})-(\d{2})-(\d{2})$/.exec(d);
      if (ymd) return new Date(+ymd[1], +ymd[2] - 1, +ymd[3]);
      const dt = d.toDate ? d.toDate() : (d instanceof Date ? d : new Date(d));
      return isNaN(dt.getTime()) ? null : dt;
    };
    const fmtDate = (d) => {
      const dt = toDate(d);
      return dt ? dt.toLocaleDateString('en-US', { year:'numeric', month:'short', day:'numeric' }) : '—';
    };
    const fmtDateTime = (d) => {
      const dt = toDate(d);
      return dt ? dt.toLocaleString('en-US', { year:'numeric', month:'short', day:'numeric', hour:'numeric', minute:'2-digit' }) : '—';
    };
    const fmtMoney = (v) => {
      if (v == null || v === '') return null;
      const n = parseFloat(String(v).replace(/[^0-9.\-]/g,''));
      if (!isFinite(n)) return null;
      return '$' + n.toLocaleString(undefined, { minimumFractionDigits: Math.round(n * 100) % 100 ? 2 : 0, maximumFractionDigits: 2 });
    };

    const customer = data.customer || {};
    const project = data.project || {};
    const timeline = Array.isArray(data.timeline) ? data.timeline : [];
    const estimates = Array.isArray(data.estimates) ? data.estimates : [];

    const fullName = customer.name
      || ((customer.firstName || '') + ' ' + (customer.lastName || '')).trim()
      || 'Customer';

    const logoSrc = this._logoSrc();

    const today = new Date().toLocaleDateString('en-US', { year:'numeric', month:'long', day:'numeric' });

    // 2026-09-15 (Kanban filter unification): was a hand-copied label map
    // (already stopping at 'closed', missing 'collections' added the same
    // day) — window.stageLabel is the canonical labeler (crm-stages.js,
    // exposed by both bootstrap modules); this file is a plain script with
    // no static import of crm-stages.js, so the local map stays ONLY as a
    // fallback for a load order this file can't otherwise guarantee.
    const STAGE_LABELS = {
      new: 'New', contacted: 'Contacted', inspected: 'Inspected',
      claim_filed: 'Claim Filed', adjuster_meeting_scheduled: 'Adjuster Mtg',
      adjuster_inspection_done: 'Adjuster Done', scope_received: 'Scope Received',
      estimate_submitted: 'Estimate Submitted', supplement_requested: 'Supplement Requested',
      supplement_approved: 'Supplement Approved', contract_signed: 'Contract Signed',
      job_created: 'Job Created', permit_pulled: 'Permit Pulled',
      materials_ordered: 'Materials Ordered', materials_delivered: 'Materials Delivered',
      crew_scheduled: 'Crew Scheduled', install_in_progress: 'Installing',
      install_complete: 'Install Complete', final_photos: 'Final Photos',
      deductible_collected: 'Deductible Collected', invoiced: 'Invoiced', final_payment: 'Final Payment',
      closed: 'Closed'
    };
    const JOB_TYPE_LABELS = { insurance: 'Insurance', cash: 'Cash', finance: 'Finance', warranty: 'Warranty', service: 'Service', repair: 'Repair' };
    const _stageLabelFor = (k) => (typeof window.stageLabel === 'function' && window.stageLabel(k)) || STAGE_LABELS[k] || k;

    const customerRowsHtml = [
      ['Customer',    fullName],
      ['Address',     customer.address],
      ['Phone',       customer.phone],
      ['Email',       customer.email],
      ['Stage',       customer.stage ? _stageLabelFor(customer.stage) : null],
      ['Lead since',  customer.createdAt ? fmtDate(customer.createdAt) : null]
    ].filter(([k, v]) => v && v !== '—').map(([k, v]) =>
      `<tr><td class="kv-k">${esc(k)}</td><td class="kv-v">${esc(v)}</td></tr>`
    ).join('');

    const projectRowsHtml = [
      ['Job type',          project.jobType ? (JOB_TYPE_LABELS[project.jobType] || project.jobType) : null],
      ['Damage type',       project.damageType],
      ['Insurance carrier', project.insCarrier],
      ['Claim #',           project.claimNumber],
      ['Claim status',      project.claimStatus],
      ['Deductible',        fmtMoney(project.deductible)],
      ['Job value',         fmtMoney(project.jobValue)],
      ['Crew',              project.crew],
      ['Scheduled',         project.scheduledDate ? fmtDate(project.scheduledDate) : null],
      ['Scope of work',     project.scopeOfWork]
    ].filter(([k, v]) => v && v !== '—').map(([k, v]) =>
      `<tr><td class="kv-k">${esc(k)}</td><td class="kv-v">${esc(v)}</td></tr>`
    ).join('');

    const TYPE_BADGE = {
      stage:         { label: 'Stage',    bg: '#dbeafe', fg: '#1a3057' },
      task:          { label: 'Task',     bg: '#fef3c7', fg: '#92400e' },
      document:      { label: 'Document', bg: '#e9d5ff', fg: '#6b21a8' },
      photo:         { label: 'Photo',    bg: '#d1fae5', fg: '#065f46' },
      communication: { label: 'Contact',  bg: '#fee2e2', fg: '#991b1b' },
      note:          { label: 'Note',     bg: '#f3f4f6', fg: '#374151' }
    };
    const timelineRowsHtml = timeline.map(t => {
      const badge = TYPE_BADGE[t.type] || TYPE_BADGE.note;
      return `
        <div class="tl-row">
          <div class="tl-time">${esc(fmtDateTime(t.time))}</div>
          <div class="tl-body">
            <div class="tl-title">
              <span class="tl-badge" style="background:${badge.bg};color:${badge.fg};">${esc(badge.label)}</span>
              <span>${esc(t.title || '')}</span>
            </div>
            ${t.desc ? `<div class="tl-desc">${esc(t.desc)}</div>` : ''}
          </div>
        </div>`;
    }).join('');

    const estimateRowsHtml = estimates.map(e => {
      const title = e.title || e.name || 'Estimate';
      // The price is in grandTotal (V2) or total / amount (Classic). Reading
      // `amount` alone printed every V2 estimate as "Draft".
      const price = [e.grandTotal, e.total, e.amount].find((v) => v != null && v !== '');
      const amount = parseFloat(String(price).replace(/[^0-9.\-]/g, '')) > 0 ? fmtMoney(price) : 'Draft';
      const created = e.createdAt ? fmtDate(e.createdAt) : '—';
      const note = e.notes || e.description || '';
      return `
        <tr><td>${esc(title)}</td><td>${esc(created)}</td><td class="num">${esc(amount)}</td></tr>
        ${note ? `<tr class="est-note"><td colspan="3">${esc(note)}</td></tr>` : ''}`;
    }).join('');

    const serviceArea = esc(cp.serviceArea || '');
    // No right-to-cancel line in the footer: this report is not an agreement.
    const customerRowsFinal = customerRowsHtml || `<tr><td class="kv-k">Customer</td><td class="kv-v">${esc(fullName)}</td></tr>`;

    return `<!DOCTYPE html>
<html lang="en"><head>
<meta charset="UTF-8">
<title>Customer Report — ${esc(fullName)}</title>
<link href="https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@700;800&family=Barlow:wght@400;500;600;700&display=swap" rel="stylesheet">
<style>
  *{margin:0;padding:0;box-sizing:border-box;}
  html,body{font-family:'Barlow',sans-serif;color:#12223d;background:#f6f6f8;}
  body{padding:24px;}
  .page{max-width:8.5in;margin:0 auto;background:#fff;box-shadow:0 2px 8px rgba(0,0,0,.08);border-radius:6px;overflow:hidden;}

  .doc-hdr{background:linear-gradient(180deg,${C.colors.primary} 0%,${C.colors.secondary} 100%);color:#fff;padding:24px 36px 18px 36px;border-bottom:6px solid ${C.colors.accent};}
  .doc-hdr-top{display:flex;justify-content:space-between;align-items:flex-start;gap:24px;}
  .doc-hdr-logo{display:block;width:160px;height:auto;background:#fff;border-radius:8px;padding:6px 10px;box-sizing:border-box;}
  .doc-hdr-contact{font:600 10.5px/1.5 Barlow,sans-serif;text-align:right;color:rgba(255,255,255,.92);letter-spacing:.02em;}
  .doc-hdr-contact > div + div{margin-top:1px;}
  .doc-hdr-co{font-family:'Barlow Condensed',sans-serif;font-weight:800;font-size:20px;letter-spacing:.04em;text-transform:uppercase;margin-top:10px;}
  .doc-hdr-tag{font:italic 400 12px/1.3 'Lato','Segoe UI',Helvetica,Arial,sans-serif;color:${C.colors.accent};margin-top:2px;}
  .doc-hdr-row{margin-top:10px;padding-top:8px;border-top:1px solid rgba(255,255,255,.18);font:600 10.5px/1.4 Barlow,sans-serif;color:rgba(255,255,255,.86);letter-spacing:.02em;}

  .doc-title{font-family:'Barlow Condensed',sans-serif;font-weight:800;text-transform:uppercase;letter-spacing:2px;font-size:26px;color:${C.colors.secondary};text-align:center;margin:18px 36px 4px 36px;padding-bottom:10px;border-bottom:3px solid ${C.colors.accent};}
  .doc-sub{text-align:center;color:#666;font:600 11px/1.3 Barlow,sans-serif;letter-spacing:.04em;margin:6px 36px 18px 36px;}

  .section{margin:18px 36px;}
  h2{font-family:'Barlow Condensed',sans-serif;font-size:13px;font-weight:800;text-transform:uppercase;letter-spacing:.18em;color:${C.colors.accent};margin:0 0 10px 0;padding-bottom:4px;border-bottom:1px solid #eee;}

  table.kv{width:100%;border-collapse:collapse;font-size:12px;}
  table.kv td{padding:7px 10px;border-bottom:1px solid #f0f0f0;vertical-align:top;}
  .kv-k{font-weight:600;color:${C.colors.primary};width:160px;white-space:nowrap;}
  .kv-v{color:#12223d;}

  .tl-row{display:flex;gap:14px;padding:10px 12px;border-left:3px solid ${C.colors.accent};background:linear-gradient(90deg,${this._rgba(C.colors.accent, '.05')} 0%,${this._rgba(C.colors.accent, '0')} 60%);border-radius:0 6px 6px 0;margin-bottom:8px;page-break-inside:avoid;break-inside:avoid;}
  .tl-time{font:600 10.5px/1.3 Barlow,sans-serif;color:#666;width:130px;flex:0 0 130px;}
  .tl-body{flex:1;min-width:0;}
  .tl-title{font:700 12px/1.3 Barlow,sans-serif;color:#12223d;display:flex;align-items:center;gap:8px;}
  .tl-badge{font:700 9px/1 Barlow,sans-serif;text-transform:uppercase;letter-spacing:.1em;padding:3px 7px;border-radius:3px;white-space:nowrap;}
  .tl-desc{font:500 11px/1.4 Barlow,sans-serif;color:#555;margin-top:3px;word-wrap:break-word;}
  .tl-empty{font:500 11px/1.4 Barlow,sans-serif;color:#999;font-style:italic;padding:8px 12px;}

  table.est{width:100%;border-collapse:collapse;font-size:12px;}
  table.est thead{background:${C.colors.primary};color:#fff;}
  table.est th,table.est td{padding:8px 10px;text-align:left;border-bottom:1px solid #e5e7eb;}
  table.est th{font:700 10.5px/1.2 Barlow,sans-serif;text-transform:uppercase;letter-spacing:.08em;}
  table.est td.num{text-align:right;font-weight:700;color:${C.colors.accent};font-family:'Barlow Condensed',sans-serif;font-size:14px;}
  table.est tr.est-note td{background:#fafafa;color:#666;font-size:11px;font-style:italic;padding-top:6px;padding-bottom:10px;}

  .doc-ftr{margin-top:24px;padding:14px 36px 18px 36px;background:linear-gradient(180deg,${C.colors.secondary} 0%,${C.colors.primary} 100%);color:rgba(255,255,255,.92);border-top:4px solid ${C.colors.accent};text-align:center;font:600 10px/1.5 Barlow,sans-serif;letter-spacing:.04em;}
  .doc-ftr .ftr-brand{display:block;font:800 11px/1.2 Barlow,sans-serif;color:#fff;letter-spacing:.1em;text-transform:uppercase;margin-bottom:3px;}
  /* Credential badge row — same markup/asset lookup as affiliateRow() in
     document-generator-templates.js (window.NBD_BADGE_ASSETS), re-skinned
     to this template's palette since it doesn't share a stylesheet. */
  .affiliates{display:flex;justify-content:center;align-items:center;gap:14px;flex-wrap:wrap;margin:18px 36px 0 36px;}
  .affiliate{border:1px solid #eee;border-radius:6px;background:#fff;padding:8px 14px;text-align:left;}
  .affiliate-name{font:700 11px/1.3 'Barlow Condensed',sans-serif;color:${C.colors.primary};letter-spacing:.04em;}
  .affiliate-num{font:500 10px Barlow,sans-serif;color:#666;margin-top:2px;}
  .affiliate-badge{display:flex;flex-direction:column;align-items:center;justify-content:center;padding:6px 12px 8px;}
  .affiliate-badge-img{display:block;height:48px;width:auto;}
  .affiliate-badge-num{font:500 10px Barlow,sans-serif;color:#666;margin-top:5px;letter-spacing:.02em;}

  @media print{
    html,body{background:#fff;}
    body{padding:0;}
    .page{max-width:none;margin:0;box-shadow:none;border-radius:0;}
    h2{page-break-after:avoid;break-after:avoid;}
    .tl-row{page-break-inside:avoid;break-inside:avoid;}
    .doc-ftr{margin-top:12px;padding:10px 36px 12px 36px;page-break-inside:avoid;break-inside:avoid;page-break-before:avoid;break-before:avoid;}
    @page{size:letter;margin:0.4in;}
  }
</style></head>
<body>
<div class="page">
  <div class="doc-hdr">
    <div class="doc-hdr-top">
      ${logoSrc ? `<img class="doc-hdr-logo" src="${logoSrc}" alt="${L.name}"/>` : ''}
      <div class="doc-hdr-contact">
        ${L.phone ? `<div>${L.phone}</div>` : ''}
        ${L.email ? `<div>${L.email}</div>` : ''}
        ${L.website ? `<div>${L.website}</div>` : ''}
      </div>
    </div>
    <div class="doc-hdr-co">${L.name}</div>
    <div class="doc-hdr-tag">${L.tagline}</div>
    <div class="doc-hdr-row">${[L.phone, L.email, L.website, L.address && esc(L.address), serviceArea].filter(Boolean).join(' &nbsp;|&nbsp; ')}</div>
  </div>

  <div class="doc-title">Customer Report</div>
  <div class="doc-sub">Prepared by ${L.name} &middot; ${esc(today)}</div>

  <div class="section">
    <h2>Customer</h2>
    <table class="kv"><tbody>${customerRowsFinal}</tbody></table>
  </div>

  ${projectRowsHtml ? `
  <div class="section">
    <h2>Project Details</h2>
    <table class="kv"><tbody>${projectRowsHtml}</tbody></table>
  </div>` : ''}

  <div class="section">
    <h2>Activity Timeline</h2>
    ${timelineRowsHtml || '<div class="tl-empty">No activity recorded yet.</div>'}
  </div>

  ${estimates.length ? `
  <div class="section">
    <h2>Estimates</h2>
    <table class="est">
      <thead><tr><th>Title</th><th>Date</th><th style="text-align:right;">Amount</th></tr></thead>
      <tbody>${estimateRowsHtml}</tbody>
    </table>
  </div>` : ''}

  ${this.affiliateRow ? this.affiliateRow() : ''}

  <div class="doc-ftr">
    <span class="ftr-brand">${L.name}</span>
    <span>${[L.phone, L.email, L.website].filter(Boolean).join(' &nbsp;|&nbsp; ')}</span>
  </div>
</div>
</body></html>`;
  },

  // CRM-037 (2026-12-14): every stacked fill form, not just the first in the
  // page. A double tap built two; Cancel removed the hidden one underneath.
  _removeFillModals() {
    for (let m, i = 0; i < 20 && (m = document.getElementById('docgenFillModal')); i++) m.remove();
  },

  renderFillFormModal(documentType) {
    const fields = this.getFormFieldsForDocumentType(documentType);
    const docName = this.DOCUMENT_TYPES[documentType]?.name || documentType;
    const self = this;
    this._removeFillModals();

    // Build auto-fill lead selector if leads available
    let leadOptions = '<option value="">— Fill manually —</option>';
    if (window._leads && window._leads.length) {
      window._leads.forEach(l => {
        const name = ((l.firstName||'')+ ' ' + (l.lastName||'')).trim() || 'Unnamed';
        leadOptions += `<option value="${this._escHtml(l.id)}">${this._escHtml(name)} — ${this._escHtml(l.address||'No address')}</option>`;
      });
    }

    // Build form fields
    let fieldsHTML = '';
    fields.forEach(f => {
      const id = 'docgen_' + f.name;
      if (f.type === 'textarea') {
        fieldsHTML += `<div style="margin-bottom:14px;"><label for="${id}" style="display:block;font-weight:600;font-size:13px;margin-bottom:4px;">${f.label}${f.required?'<span style="color:var(--orange,#bd5728);">*</span>':''}</label>
          <textarea id="${id}" rows="3" style="width:100%;padding:10px;border:1px solid #ddd;border-radius:6px;font-size:14px;resize:vertical;font-family:inherit;" placeholder="${f.label}"></textarea></div>`;
      } else if (f.type === 'select') {
        const opts = (f.options||[]).map(o => `<option value="${o}"${f.default === o ? ' selected' : ''}>${o.charAt(0).toUpperCase()+o.slice(1)}</option>`).join('');
        fieldsHTML += `<div style="margin-bottom:14px;"><label for="${id}" style="display:block;font-weight:600;font-size:13px;margin-bottom:4px;">${f.label}</label>
          <select id="${id}" style="width:100%;padding:10px;border:1px solid #ddd;border-radius:6px;font-size:14px;">${opts}</select></div>`;
      } else {
        fieldsHTML += `<div style="margin-bottom:14px;"><label for="${id}" style="display:block;font-weight:600;font-size:13px;margin-bottom:4px;">${f.label}${f.required?'<span style="color:var(--orange,#bd5728);">*</span>':''}</label>
          <input type="text" id="${id}" style="width:100%;padding:10px;border:1px solid #ddd;border-radius:6px;font-size:14px;" placeholder="${f.label}"></div>`;
      }
    });

    const modal = document.createElement('div');
    modal.id = 'docgenFillModal';
    modal.style.cssText = 'position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,0.7);display:flex;align-items:center;justify-content:center;z-index:10010;';
    modal.innerHTML = `
      <div style="background:#fff;color:#12223d;border-radius:12px;max-width:600px;width:95%;max-height:85vh;overflow:hidden;display:flex;flex-direction:column;">
        <div style="padding:20px 24px;border-bottom:2px solid #eee;display:flex;justify-content:space-between;align-items:center;">
          <div><div style="font-size:10px;color:#1a3057;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;">Generate Document</div>
          <div style="font-size:18px;font-weight:700;color:#12223d;font-family:'Helvetica Neue',Arial,sans-serif;">${docName}</div></div>
          <button type="button" data-dg-action="closeFillModal" aria-label="Close" style="background:none;border:none;font-size:24px;cursor:pointer;color:#999;">&times;</button>
        </div>
        <div style="flex:1;overflow-y:auto;padding:20px 24px;">
          <div style="margin-bottom:16px;">
            <label for="docgen_leadSelect" style="display:block;font-weight:600;font-size:13px;margin-bottom:4px;">Auto-fill from Lead</label>
            <select id="docgen_leadSelect" data-dg-leadselect style="width:100%;padding:10px;border:1px solid #ddd;border-radius:6px;font-size:14px;">${leadOptions}</select>
          </div>
          <div style="border-top:1px solid #eee;padding-top:16px;">${fieldsHTML}</div>
        </div>
        <div style="padding:16px 24px;border-top:2px solid #eee;display:flex;justify-content:flex-end;gap:10px;">
          <button data-dg-action="closeFillModal" style="background:#6c757d;color:#fff;border:none;padding:10px 20px;border-radius:6px;cursor:pointer;">Cancel</button>
          <button data-dg-action="submit" data-dg-id="${documentType}" style="background:var(--orange,#bd5728);color:#fff;border:none;padding:10px 24px;border-radius:6px;cursor:pointer;font-weight:600;">Generate Document</button>
        </div>
      </div>`;
    document.body.appendChild(modal);
    // CRM audit 2026-11-06 (VW-F56): Escape, Tab trap and focus return, the
    // shared contract (overlay-a11y.js). Escape does what Cancel does.
    if (window.nbdOverlay) window.nbdOverlay.attach(modal, { label: 'Generate ' + docName, close: () => modal.remove() });

    // Wave 28: change-delegate for the lead-select (replaces inline onchange).
    const _docgenLeadSelect = modal.querySelector('[data-dg-leadselect]');
    if (_docgenLeadSelect) {
      _docgenLeadSelect.addEventListener('change', (e) => window._docgenAutoFill(e.target.value));
    }

    // Auto-fill handler
    window._docgenAutoFill = function(leadId) {
      if (!leadId || !window._leads) return;
      const lead = window._leads.find(l => l.id === leadId);
      if (!lead) return;
      const fullName = ((lead.firstName||'')+' '+(lead.lastName||'')).trim();
      // The price is the lead's PRIMARY estimate's locked total when it has one
      // (review R2-2-4, 2026-10-06) — lead.jobValue lagged a re-saved estimate.
      const _pe = lead.primaryEstimateId ? (window._estimates || []).find(e => e && e.id === lead.primaryEstimateId) : null;
      const _peVal = _pe ? (Number(_pe.grandTotal || _pe.total || _pe.amount) || 0) : 0;
      const _price = _peVal > 0 ? _peVal : (lead.jobValue||lead.estimateAmount||'');
      const map = {
        homeownerName: fullName,
        address: lead.address||'',
        phone: lead.phone||'', homeownerPhone: lead.phone||'',
        email: lead.email||'', homeownerEmail: lead.email||'',
        claimNumber: lead.claimNumber||'',
        policyNumber: lead.policyNumber||'',
        insuranceCompany: lead.insCarrier||lead.insuranceCompany||'',
        totalPrice: _price,
        contractPrice: _price,
        totalAmount: _price,
        originalApproved: lead.estimateAmount||lead.jobValue||'',
        estimatedRepairCost: lead.estimateAmount||lead.jobValue||'',
        projectDescription: lead.scopeOfWork||lead.notes||'',
        scopeSummary: lead.scopeOfWork||lead.notes||'',
        workPerformed: lead.scopeOfWork||lead.notes||'',
        workDescription: lead.scopeOfWork||lead.notes||'',
        projectType: lead.jobType||'',
        dateOfLoss: lead.dateOfLoss||'',
        damageType: lead.damageType||'',
        startDate: lead.scheduledDate||'',
        completionDate: lead.completionDate||'',
        inspectorName: lead.assignedTo||'',
        deductibleAmount: lead.deductibleOrOwedByHO||'',
        notes: lead.notes||'',
        // 2026-09-17: 'better', not 'best' — matches every sibling default
        // in this file. lead.warrantyTier is never written anywhere in this
        // codebase (this fallback modal only runs if DocPreflight's own
        // estimate.tier-sourced field fails to load at all).
        warrantyTier: lead.warrantyTier||'better',
        estimatedTimeline: lead.estimatedTimeline||''
      };
      Object.keys(map).forEach(k => {
        const el = document.getElementById('docgen_'+k);
        if (el && map[k]) el.value = map[k].toString().trim();
      });
    };

    // Submit handler
    window._docgenSubmit = function(type) {
      const data = {};
      const missing = [];
      fields.forEach(f => {
        const el = document.getElementById('docgen_'+f.name);
        if (el) {
          data[f.name] = el.value;
          // The * was decorative: a certificate generated with a blank
          // homeowner or "work performed" line. (Blank hand-fill copies go
          // through the row's separate Blank button, not this form.)
          const empty = f.required && !String(el.value || '').trim();
          el.style.borderColor = empty ? '#dc2626' : '#ddd';
          if (empty) missing.push(f.label);
        }
      });
      if (missing.length) {
        if (typeof window.showToast === 'function') window.showToast('Fill in: ' + missing.join(', '), 'error');
        return;
      }
      // NEW-D2: thread the chosen lead through so generate()'s _leadIdEarly is
      // non-null and the document actually persists to leads/{id}/documents +
      // Storage (and the e-sign hook can arm). The "Auto-fill from Lead" select
      // is not part of `fields`, so without this its value was dropped and
      // "Save to Customer" from the Template Library was a silent no-op.
      const _sel = document.getElementById('docgen_leadSelect');
      if (_sel && _sel.value) data.leadId = _sel.value;
      self._removeFillModals();
      self.generate(type, data);
    };
  },

  /**
   * Get form fields for a document type
   * @private
   * @param {string} type - Document type
   * @returns {array} Field definitions
   */
  // Every tier, cheapest first (five since 2026-10-02) — from the shared
  // config, with an inline copy for a page that didn't load it. The warranty
  // pickers below default to 'good' (their first option before Economy).
  _tierOptions() {
    const cfg = (typeof window !== 'undefined') ? window.NBD_ESTIMATE_CONFIG : null;
    return (cfg && Array.isArray(cfg.TIER_ORDER)) ? cfg.TIER_ORDER.slice() : ['economy', 'good', 'better', 'best', 'beyond'];
  },

  getFormFieldsForDocumentType(type) {
    const commonFields = [
      { name: 'homeownerName', label: 'Homeowner Name', required: true },
      { name: 'address', label: 'Property Address', required: true },
      { name: 'phone', label: 'Phone Number', required: false },
      { name: 'email', label: 'Email Address', required: false }
    ];

    const insuranceFields = [
      { name: 'claimNumber', label: 'Claim Number', required: true },
      { name: 'policyNumber', label: 'Policy Number', required: false },
      { name: 'insuranceCompany', label: 'Insurance Company', required: true },
      { name: 'dateOfLoss', label: 'Date of Loss', required: true }
    ];

    const typeSpecificFields = {
      proposal: [
        ...commonFields,
        { name: 'projectDescription', label: 'Project Description', required: true, type: 'textarea' },
        { name: 'totalPrice', label: 'Total Price', required: true },
        { name: 'warrantyTier', label: 'Warranty Tier', required: true, type: 'select', options: this._tierOptions(), default: 'good' }
      ],
      contract: [
        ...commonFields,
        { name: 'contractPrice', label: 'Contract Price', required: true },
        { name: 'projectDescription', label: 'Scope of Work', required: true, type: 'textarea' },
        { name: 'startDate', label: 'Start Date', required: true },
        { name: 'estimatedCompletion', label: 'Estimated Completion', required: true },
        { name: 'warrantyTier', label: 'Warranty Tier', required: true, type: 'select', options: this._tierOptions(), default: 'good' }
      ],
      inspectionHomeowner: [
        ...commonFields,
        { name: 'inspectorName', label: 'Inspector Name', required: true },
        { name: 'overallConditionGrade', label: 'Overall Grade', required: true, type: 'select', options: ['A', 'B', 'C', 'D', 'F'] },
        { name: 'damageType', label: 'Type of Damage', required: false },
        { name: 'projectDescription', label: 'Notes / Findings', required: false, type: 'textarea' }
      ],
      inspectionInsurance: [
        ...commonFields,
        ...insuranceFields,
        { name: 'damageType', label: 'Type of Damage', required: true },
        { name: 'estimatedRepairCost', label: 'Estimated Repair Cost', required: true },
        { name: 'inspectorName', label: 'Inspector Name', required: false }
      ],
      warranty_certificate: [
        ...commonFields,
        { name: 'warrantyTier', label: 'Warranty Tier', required: true, type: 'select', options: this._tierOptions(), default: 'good' },
        { name: 'workPerformed', label: 'Work Performed', required: true, type: 'textarea' },
        { name: 'issueDate', label: 'Issue Date', required: false }
      ],
      supplement_request: [
        ...commonFields,
        ...insuranceFields,
        { name: 'originalApproved', label: 'Original Approved Amount', required: true },
        { name: 'justification', label: 'Justification / Reason', required: true, type: 'textarea' }
      ],
      scope_of_work: [
        ...commonFields,
        { name: 'projectDescription', label: 'Project Description', required: true, type: 'textarea' },
        { name: 'materials', label: 'Material Specifications', required: false, type: 'textarea' },
        { name: 'estimatedTimeline', label: 'Estimated Timeline', required: false },
        { name: 'exclusions', label: 'Exclusions', required: false, type: 'textarea' }
      ],
      work_authorization: [
        ...commonFields,
        { name: 'scopeSummary', label: 'Scope Summary', required: true, type: 'textarea' },
        { name: 'startDate', label: 'Authorized Start Date', required: true },
        { name: 'emergencyContact', label: 'Emergency Contact', required: false },
        { name: 'accessInstructions', label: 'Property Access Instructions', required: false, type: 'textarea' },
        { name: 'isInsurance', label: 'Insurance Job?', required: false, type: 'select', options: ['false', 'true'] },
        { name: 'claimNumber', label: 'Claim Number', required: false },
        { name: 'insuranceCompany', label: 'Insurance Company', required: false }
      ],
      certificate_of_completion: [
        ...commonFields,
        { name: 'scopeSummary', label: 'Work Performed', required: true, type: 'textarea' },
        { name: 'startDate', label: 'Start Date', required: true },
        { name: 'completionDate', label: 'Completion Date', required: true },
        { name: 'inspectorName', label: 'Inspector / Crew Lead', required: false },
        { name: 'warrantyTier', label: 'Warranty Tier', required: false, type: 'select', options: this._tierOptions(), default: 'good' }
      ],
      change_order: [
        ...commonFields,
        { name: 'originalContractNumber', label: 'Original Contract #', required: true },
        { name: 'originalContractDate', label: 'Original Contract Date', required: false },
        { name: 'changeOrderNumber', label: 'Change Order #', required: true },
        { name: 'changesDescription', label: 'Description of Changes', required: true, type: 'textarea' },
        { name: 'originalTotal', label: 'Original Contract Total', required: true },
        { name: 'scheduleImpact', label: 'Schedule Impact', required: false }
      ],
      invoice: [
        ...commonFields,
        { name: 'homeownerPhone', label: 'Homeowner Phone', required: false },
        { name: 'homeownerEmail', label: 'Homeowner Email', required: false },
        { name: 'invoiceNumber', label: 'Invoice Number', required: true },
        { name: 'dueDate', label: 'Due Date', required: false },
        { name: 'totalAmount', label: 'Total Amount', required: true },
        { name: 'taxRate', label: 'Tax Rate (decimal, e.g. 0.06)', required: false },
        { name: 'paymentsReceived', label: 'Payments Already Received', required: false },
        { name: 'claimNumber', label: 'Claim # (if insurance)', required: false },
        { name: 'insuranceCompany', label: 'Insurance Company', required: false },
        { name: 'notes', label: 'Notes', required: false, type: 'textarea' }
      ],
      company_intro: [],
      before_after_report: [
        ...commonFields,
        { name: 'projectType', label: 'Project Type', required: true },
        { name: 'startDate', label: 'Start Date', required: false },
        { name: 'completionDate', label: 'Completion Date', required: false },
        { name: 'workDescription', label: 'Work Description', required: true, type: 'textarea' }
      ],
      financing_options: [
        { name: 'homeownerName', label: 'Homeowner Name', required: false },
        { name: 'totalPrice', label: 'Project Total', required: true }
      ],
      referral_card: [],
      material_delivery: [
        ...commonFields,
        { name: 'deliveryDate', label: 'Delivery Date', required: true },
        { name: 'deliveryTime', label: 'Delivery Window', required: false },
        { name: 'startDate', label: 'Project Start Date', required: false }
      ],
      storm_checklist: [],
      claim_guide: [],
      door_hanger: [],
      neighborhood_mailer: [
        { name: 'neighborhoodName', label: 'Neighborhood Name', required: true }
      ],
      testimonial_sheet: [],
      thank_you: [
        ...commonFields,
        { name: 'projectType', label: 'Project Type', required: true },
        { name: 'completionDate', label: 'Completion Date', required: false }
      ],
      payment_agreement: [
        ...commonFields,
        { name: 'totalAmount', label: 'Total Contract Amount', required: true },
        { name: 'depositAmount', label: 'Deposit Amount', required: false },
        { name: 'depositDue', label: 'Deposit Due', required: false },
        { name: 'progressAmount', label: 'Progress Payment Amount', required: false },
        { name: 'progressDue', label: 'Progress Payment Due', required: false },
        { name: 'finalAmount', label: 'Final Payment Amount', required: false },
        { name: 'finalDue', label: 'Final Payment Due', required: false },
        { name: 'projectDescription', label: 'Project Description', required: false, type: 'textarea' }
      ],
      // Only the address is manual — _attachStormHistory() geocodes it and
      // fetches the NOAA storm history itself once this fill form submits.
      // (The "Auto-fill from Lead" dropdown above already maps `address`
      // from the selected lead, so picking a lead is normally enough.)
      storm_history_report: [
        { name: 'address', label: 'Property Address', required: true }
      ]
    };

    return typeSpecificFields[type] || commonFields;
  }

};

// Export to window
if (typeof module !== 'undefined' && module.exports) {
  module.exports = window.NBDDocGen;
}


// ── CSP-safe delegation for 9 data-dg-action attrs in document-generator.js
//    (close window, print, dismiss fill modal, submit doc gen).
(function () {
  if (_NBD_DG_DELEGATE_BOUND) return;
  _NBD_DG_DELEGATE_BOUND = true;
  document.addEventListener('click', function (ev) {
    const t = ev.target.closest && ev.target.closest('[data-dg-action]');
    if (!t) return;
    const action = t.dataset.dgAction;
    const id = t.dataset.dgId;
    try {
      switch (action) {
        case 'closeWindow':     window.close(); break;
        case 'print':           window.print(); break;
        case 'closeFillModal':  { for (let m, i = 0; i < 20 && (m = document.getElementById('docgenFillModal')); i++) m.remove(); break; }
        case 'submit':          if (typeof window._docgenSubmit === 'function') window._docgenSubmit(id); break;
        default:                console.warn('[doc-generator] no dispatch for', action);
      }
    } catch (e) { console.error('[doc-generator] dispatch ' + action + ' failed:', e); }
  });
})();

// "Your PDF Templates" (/pro/pdf-templates, 2026-12-18): one row under the
// Library's Roofing Contract. Built here, in the lazy docgen bundle, because
// dashboard.html and the boot scripts sit at their size ceilings
// (tests/dashboard-boot-budget). Runs when this bundle loads and again from
// dashboard-ui.js _injectBlankButtons when the Library opens. Idempotent.
window._injectPdfTemplatesRow = function () {
  Promise.resolve().then(window._injectTemplateBuilderRow); // goes in above this row, so it runs after it
  var c = document.querySelector('.tl-doc-row[data-target="contract"]'), p = c && c.parentNode;
  if (!p || p.querySelector('a[href="/pro/pdf-templates"]')) return;
  // [tag, class, text, parent index]: built with textContent, no markup strings.
  var made = [];
  [['a', 'tl-doc-row'], ['div', 'tl-doc-icon chip-green', '\uD83D\uDCCE', 0], ['div', 'tl-doc-info', '', 0],
   ['div', 'tl-doc-name', 'Your PDF Templates', 2],
   ['div', 'tl-doc-desc', 'Upload your own contract PDF, fill it for a customer, and make a signing link to share yourself', 2],
   ['div', 'tl-doc-arrow', '\u2192', 0]].forEach(function (s) {
    var n = document.createElement(s[0]);
    n.className = s[1];
    if (s[2]) n.textContent = s[2];
    if (made.length) made[s[3]].appendChild(n);
    made.push(n);
  });
  made[0].setAttribute('href', '/pro/pdf-templates');
  p.insertBefore(made[0], p.children[[].indexOf.call(p.children, c) + 1] || null);
  var n = p.parentNode && p.parentNode.querySelector('.tl-cat-count');
  var count = p.querySelectorAll('.tl-doc-row').length;
  if (n) n.textContent = count + ' docs';
  // The filter chips count the same rows (J-006 SWP-022: "Contracts 5" sat
  // over a section reading "6 docs", and All stayed one short).
  var cat = p.closest && p.closest('.tl-category');
  var key = cat ? cat.getAttribute('data-cat') : '';
  var chip = key && document.querySelector('.tl-filter-btn[data-arg="' + key + '"] .tl-filter-count');
  if (chip) chip.textContent = String(count);
  var all = document.querySelector('.tl-filter-btn[data-arg="all"] .tl-filter-count');
  if (all) all.textContent = String(document.querySelectorAll('#tlCategories .tl-doc-row').length);
};
try { window._injectPdfTemplatesRow(); } catch (e) { console.warn('pdf templates row failed:', e); }

// Template Builder (2026-12-22, J-055): the Library row for /pro/template-builder,
// above Your PDF Templates. Only with the templateBuilder switch on (off by
// default), so nothing shows until it is turned on. Idempotent.
window._injectTemplateBuilderRow = function () {
  if (!(window.NBDFlags && window.NBDFlags.enabled('templateBuilder'))) return;
  var pdf = document.querySelector('a.tl-doc-row[href="/pro/pdf-templates"]'), p = pdf && pdf.parentNode;
  if (!p || p.querySelector('a[href="/pro/template-builder"]')) return;
  var row = pdf.cloneNode(true);
  row.setAttribute('href', '/pro/template-builder');
  row.querySelector('.tl-doc-icon').textContent = '\uD83E\uDDF1';
  row.querySelector('.tl-doc-name').textContent = 'Template Builder';
  row.querySelector('.tl-doc-desc').textContent = 'Start from a ready-made format, make it yours, pick a look, and fill it in for a customer';
  p.insertBefore(row, pdf);
  var n = p.parentNode && p.parentNode.querySelector('.tl-cat-count');
  var count = p.querySelectorAll('.tl-doc-row').length;
  if (n) n.textContent = count + ' docs';
  // The filter chips count this row too, as they do for the one below it.
  var cat = p.closest && p.closest('.tl-category');
  var chip = cat && document.querySelector('.tl-filter-btn[data-arg="' + cat.getAttribute('data-cat') + '"] .tl-filter-count');
  if (chip) chip.textContent = String(count);
  var all = document.querySelector('.tl-filter-btn[data-arg="all"] .tl-filter-count');
  if (all) all.textContent = String(document.querySelectorAll('#tlCategories .tl-doc-row').length);
};
if (window.addEventListener) window.addEventListener('nbd:flags-loaded', window._injectTemplateBuilderRow);
window._injectTemplateBuilderRow();

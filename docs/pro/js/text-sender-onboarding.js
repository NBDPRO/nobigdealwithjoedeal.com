/**
 * text-sender-onboarding.js — Settings → 🤖 AI Texting → "Your own texting
 * number" (2026-12-12).
 *
 * A company other than NBD texts only from its OWN approved sender: its own
 * Twilio subaccount, A2P brand (its own EIN), campaign and number
 * (functions/tenant-text-sender*.js). This file draws where that stands and,
 * once the platform takes applications (getSettings.ownSenderOpen), the form
 * the owner fills in. The answers go to the textSender callable; a person at
 * NBD Pro checks them before anything is filed with the carriers, and every
 * step that costs money is run by that person, never from this screen.
 *
 * sms-compliance-settings.js calls NBDTextSender.panelHtml(settings) in place
 * of its "needs registration" panel. No inline handlers: one delegated
 * listener scoped to #smsComplianceMount [data-tts-action].
 */
(function () {
  'use strict';
  if (typeof window === 'undefined') return;
  if (window.NBDTextSender && window.NBDTextSender.__v === 1) return;

  const BUSINESS_TYPES = ['Corporation', 'Limited Liability Corporation', 'Partnership', 'Co-operative', 'Non-profit Corporation'];
  const JOB_POSITIONS = ['CEO', 'GM', 'VP', 'Director', 'CFO', 'General Counsel', 'Other'];

  let _editing = false;

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toast = (m, k) => { if (typeof window.showToast === 'function') window.showToast(m, k || 'info'); };

  async function callable(payload) {
    if (!window._httpsCallable) {
      const mod = await import('/assets/vendor/firebase/10.12.2/firebase-functions.js');
      window._httpsCallable = mod.httpsCallable;
    }
    if (!window._functions) throw new Error('Functions SDK unavailable');
    const res = await window._httpsCallable(window._functions, 'textSender')(payload || {});
    return res && res.data;
  }

  function claims() { return window._userClaims || {}; }
  function uid() {
    return (window._user && window._user.uid) || (window.auth && window.auth.currentUser && window.auth.currentUser.uid) || null;
  }
  /** Owner or company_admin — the roles the server lets send the answers. */
  function isAdmin() {
    const c = claims();
    const role = String(c.role || '').toLowerCase();
    if (role === 'company_admin' || role === 'admin') return true;
    return !role && (!c.companyId || c.companyId === uid());
  }

  const STATUS_TITLE = {
    none: 'Get your own texting number',
    applied: 'Your answers are with NBD Pro for a check',
    approved: 'Checked: your number is being set up',
    provisioning: 'Your number is being set up',
    in_review: 'The phone carriers are reviewing your company',
    failed: 'Your texting setup needs a change',
    suspended: 'Texting for your company is on hold',
    active: 'Your own texting number is live',
  };
  const STEP_STATE = { waiting: 'Not started', done: 'Done', in_review: 'Carriers reviewing', failed: 'Needs a change' };

  function stepsHtml(view) {
    if (!view || !view.steps || view.status === 'none' || view.status === 'applied') return '';
    return '<div class="mb-md">' + view.steps.map((s) => `<div class="row-card mb-12">
        <div class="body-13">${esc(s.label)}</div>
        <div class="meta-10">${esc(STEP_STATE[s.state] || s.state)}</div>
      </div>`).join('') + '</div>';
  }

  function field(id, label, value, opts) {
    const o = opts || {};
    return `<label class="meta-10" for="${id}">${esc(label)}</label>
      <input type="${o.type || 'text'}" id="${id}" class="ui-input-lg mb-12" value="${esc(value)}" ${o.max ? 'maxlength="' + o.max + '"' : ''} ${o.placeholder ? 'placeholder="' + esc(o.placeholder) + '"' : ''} autocomplete="off">`;
  }
  function select(id, label, values, current) {
    return `<label class="meta-10" for="${id}">${esc(label)}</label>
      <select id="${id}" class="ui-input-lg mb-12">${values.map((v) => `<option value="${esc(v)}"${v === current ? ' selected' : ''}>${esc(v)}</option>`).join('')}</select>`;
  }

  const money = (c) => '$' + (Number(c || 0) / 100).toFixed(2);

  /** What the carriers' fees come to. Your company pays them, on its NBD Pro bill. */
  function feesHtml(view) {
    const f = view && view.fees;
    if (!f || !Array.isArray(f.lines)) return '';
    const rows = f.lines.map((l) => {
      const parts = [];
      if (l.oneTimeCents) parts.push(money(l.oneTimeCents) + ' once');
      if (l.monthlyCents) parts.push(money(l.monthlyCents) + ' a month');
      return `<div class="row-card mb-12"><div class="body-13">${esc(l.label)}</div><div class="meta-10">${esc(parts.join(', then '))}</div></div>`;
    }).join('');
    const accepted = view.application && view.application.feesAccepted;
    return `<div class="body-13 mb-12">What the phone carriers charge (Twilio's price, passed on as is)</div>
      ${rows}
      <div class="meta-10 mb-12">About ${esc(money(f.oneTimeCents))} to set up, then about ${esc(money(f.monthlyCents))} a month once your number is live. These go on your NBD Pro bill as each step is done. Nothing is charged until that step runs.</div>
      <label class="body-13 mb-12" for="ttsFees"><input type="checkbox" id="ttsFees"${accepted ? ' checked' : ''}> My company pays these fees on its NBD Pro bill</label>`;
  }

  function formHtml(view) {
    const a = (view && view.application) || {};
    const ad = a.address || {};
    const r = a.rep || {};
    return `<div class="card-7 mb-12" role="group" aria-label="Your company's texting registration">
      <div class="body-13 mb-12">The phone carriers register each company that texts its customers. They check these answers against your IRS record, so use your legal name and EIN exactly as the IRS has them.</div>
      ${field('ttsLegalName', 'Legal business name', a.legalName, { max: 120 })}
      ${field('ttsEin', 'EIN (9 digits)' + (a.einMasked ? ' — on file: ' + a.einMasked : ''), '', { max: 12, placeholder: '12-3456789' })}
      ${select('ttsBusinessType', 'Business type', BUSINESS_TYPES, a.businessType || 'Limited Liability Corporation')}
      ${field('ttsWebsite', 'Website (https://)', a.website, { type: 'url', max: 200 })}
      ${field('ttsStreet', 'Street address', ad.street, { max: 120 })}
      ${field('ttsStreet2', 'Suite or unit (optional)', ad.streetSecondary, { max: 60 })}
      ${field('ttsCity', 'City', ad.city, { max: 60 })}
      ${field('ttsRegion', 'State (2 letters)', ad.region, { max: 2, placeholder: 'OH' })}
      ${field('ttsPostal', 'ZIP code', ad.postalCode, { max: 5 })}
      <div class="body-13 mb-12">Who the carriers can contact at your company</div>
      ${field('ttsFirst', 'First name', r.firstName, { max: 60 })}
      ${field('ttsLast', 'Last name', r.lastName, { max: 60 })}
      ${field('ttsTitle', 'Job title', r.title, { max: 60, placeholder: 'Owner' })}
      ${select('ttsPosition', 'Closest job position', JOB_POSITIONS, r.jobPosition || 'CEO')}
      ${field('ttsEmail', 'Email', r.email, { type: 'email', max: 120 })}
      ${field('ttsPhone', 'Phone', '', { type: 'tel', max: 20 })}
      <div class="body-13 mb-12">Pages on your website the carriers look at</div>
      ${field('ttsOptIn', 'Where customers agree to texts (your estimate or contact form)', a.optInUrl, { type: 'url', max: 200 })}
      ${field('ttsPrivacy', 'Privacy policy', a.privacyPolicyUrl, { type: 'url', max: 200 })}
      ${field('ttsTerms', 'Terms', a.termsUrl, { type: 'url', max: 200 })}
      ${field('ttsArea', 'Area code you would like (optional)', a.areaCode, { max: 3, placeholder: '513' })}
      ${feesHtml(view)}
      <div class="meta-10 mb-12">Nothing is filed until a person at NBD Pro checks your answers. Your EIN is stored for this registration only and shown back masked.</div>
      <div class="fwgap-8">
        <button type="button" class="btn btn-orange" data-tts-action="submit">Send for review</button>
        ${view && view.application ? '<button type="button" class="btn btn-ghost" data-tts-action="cancel">Cancel</button>' : ''}
      </div>
    </div>`;
  }

  /** The panel sms-compliance-settings.js shows for a company without its own approved sender. */
  function panelHtml(settings) {
    const s = settings || {};
    const view = s.ownSender || null;
    if (!s.ownSenderOpen) {
      return `<div class="panel mb-md">
        <div class="panel-hdr"><div><div class="panel-label">Texting</div><div class="panel-title">Texting needs registration — coming soon</div></div></div>
        <div class="panel-body"><div class="body-13">Texts from the CRM are paused for your company until your own texting registration is set up. Calls and email still work.</div></div>
      </div>`;
    }
    const status = (view && view.status) || 'none';
    const admin = isAdmin();
    const canEdit = admin && view && view.canApply;
    const showForm = canEdit && (status === 'none' || _editing);
    const lines = [];
    if (status === 'none') lines.push('Texts from the CRM are paused for your company until it has its own registered number. Calls and email still work.');
    if (status === 'applied') lines.push('A person at NBD Pro checks your answers before anything is filed with the carriers.');
    if (status !== 'none' && status !== 'active' && !showForm) lines.push('The carriers\' fees go on your NBD Pro bill as each step is done.');
    if (status === 'in_review' || status === 'provisioning' || status === 'approved') lines.push('Carrier review usually takes a few days to a few weeks. Texts stay paused until it is done.');
    if (view && view.note) lines.push(view.note);
    if (!admin && status !== 'active') lines.push('Only the owner or a company admin can fill in or change these answers.');
    const legal = view && view.application ? `<div class="meta-10 mb-12">${esc(view.application.legalName)} · EIN ${esc(view.application.einMasked || '')}</div>` : '';
    return `<div class="panel mb-md">
      <div class="panel-hdr"><div><div class="panel-label">Texting</div><div class="panel-title">${esc(STATUS_TITLE[status] || STATUS_TITLE.none)}</div></div></div>
      <div class="panel-body">
        ${lines.map((l) => `<div class="body-13 mb-12">${esc(l)}</div>`).join('')}
        ${legal}
        ${stepsHtml(view)}
        ${showForm ? formHtml(view) : ''}
        ${canEdit && !showForm ? '<button type="button" class="btn btn-ghost" data-tts-action="edit">Change my answers</button>' : ''}
      </div>
    </div>`;
  }

  function val(id) {
    const el = document.getElementById(id);
    return String((el && el.value) || '').trim();
  }

  function readForm() {
    const app = {
      legalName: val('ttsLegalName'), ein: val('ttsEin'), businessType: val('ttsBusinessType'), companyType: 'private',
      website: val('ttsWebsite'),
      address: { street: val('ttsStreet'), streetSecondary: val('ttsStreet2'), city: val('ttsCity'), region: val('ttsRegion'), postalCode: val('ttsPostal') },
      rep: { firstName: val('ttsFirst'), lastName: val('ttsLast'), title: val('ttsTitle'), jobPosition: val('ttsPosition'), email: val('ttsEmail'), phone: val('ttsPhone') },
      optInUrl: val('ttsOptIn'), privacyPolicyUrl: val('ttsPrivacy'), termsUrl: val('ttsTerms'),
    };
    if (val('ttsArea')) app.areaCode = val('ttsArea');
    const fees = document.getElementById('ttsFees');
    app.feesAccepted = !!(fees && fees.checked);
    return app;
  }

  function rerender() {
    if (window.NBDSmsCompliance && typeof window.NBDSmsCompliance.load === 'function') return window.NBDSmsCompliance.load();
    return null;
  }

  async function act(t) {
    const action = t.getAttribute('data-tts-action');
    if (action === 'edit') { _editing = true; if (window.NBDSmsCompliance) window.NBDSmsCompliance.render(); return; }
    if (action === 'cancel') { _editing = false; if (window.NBDSmsCompliance) window.NBDSmsCompliance.render(); return; }
    if (action === 'submit') {
      t.disabled = true;
      try {
        await callable({ action: 'submitApplication', application: readForm() });
        _editing = false;
        toast('Sent for review. We will show the next step here.', 'success');
        await rerender();
      } catch (e) {
        const fields = e && e.details && Array.isArray(e.details.fields) ? e.details.fields : null;
        toast(fields && fields.length ? 'Check these answers: ' + fields.join(', ') : ((e && e.message) || 'Could not send'), 'error');
        t.disabled = false;
      }
    }
  }

  document.addEventListener('click', (ev) => {
    const t = ev.target && ev.target.closest && ev.target.closest('#smsComplianceMount [data-tts-action]');
    if (t) act(t);
  });

  window.NBDTextSender = { __v: 1, panelHtml, _readForm: readForm };
})();

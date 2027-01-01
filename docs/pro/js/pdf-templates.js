/**
 * pdf-templates.js — /pro/pdf-templates (2026-12-18).
 *
 * The rep's own uploaded PDF templates (functions/pdf-templates.js):
 *   - upload a PDF as a new template (the built-in Roofing Contract is never
 *     touched; a template can stand in for it, and unticking brings it back),
 *   - place its fields in /pro/esign-setup?template=<id>,
 *   - set the contractor signature line printed by the "Contractor signature
 *     line" fill box,
 *   - fill a copy for one customer, saved as a draft on that customer's
 *     Documents tab. The rep types the homeowner, signer and money for each
 *     copy (the record's name is only offered as a button: a record can be
 *     in a property manager's name),
 *   - type or tick the template's own named boxes (scope of work, a
 *     milestone, a price per sheet, "deposit" or "milestones") for that copy,
 *     and name a co-owner who signs their own boxes after the first signer,
 *   - create a signing link for that copy WITHOUT sending anything: the
 *     link is minted with sendEmail:false and shown for the rep to copy,
 *   - share a template with the team (2026-12-22): teammates see it here and
 *     fill copies for their own customers, and only its owner can change it.
 *
 * ?use=<id> opens "Fill for a customer" for that template (the Template
 * Library's Roofing Contract row comes here when a template replaces it).
 */

import { initializeApp, getApps } from '/assets/vendor/firebase/10.12.2/firebase-app.js';
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from '/assets/vendor/firebase/10.12.2/firebase-app-check.js';
import { getAuth, onAuthStateChanged } from '/assets/vendor/firebase/10.12.2/firebase-auth.js';
import { getStorage, ref as storageRef, uploadBytes } from '/assets/vendor/firebase/10.12.2/firebase-storage.js';
import { getFunctions, httpsCallable } from '/assets/vendor/firebase/10.12.2/firebase-functions.js';
import { getFirestore, collection, query, where, getDocs } from '/assets/vendor/firebase/10.12.2/firebase-firestore.js';
import { connectEmulatorsIfLocal, emulatorAppCheckIfLocal } from './nbd-emulator-connect.js';

const firebaseConfig = {
  apiKey: 'AIzaSyDTrotINzl2YjdGbH25BpC-FPv8i_fXNvg',
  authDomain: 'nobigdeal-pro.firebaseapp.com',
  projectId: 'nobigdeal-pro',
  storageBucket: 'nobigdeal-pro.firebasestorage.app',
  messagingSenderId: '717435841570',
  appId: '1:717435841570:web:c2338e11052c96fde02e7b',
};
const app = getApps().length ? getApps()[0] : initializeApp(firebaseConfig);
const _emuAppCheck = await emulatorAppCheckIfLocal(app);
try {
  if (!_emuAppCheck && typeof window.__NBD_APP_CHECK_KEY === 'string' && window.__NBD_APP_CHECK_KEY) {
    initializeAppCheck(app, {
      provider: new ReCaptchaEnterpriseProvider(window.__NBD_APP_CHECK_KEY),
      isTokenAutoRefreshEnabled: true,
    });
  }
} catch (_) {}
const auth = getAuth(app);
const storage = getStorage(app);
const db = getFirestore(app);
const fns = getFunctions(app, 'us-central1');
try { await connectEmulatorsIfLocal({ auth, functions: fns, storage, db }); } catch (_) {}

const call = (name, data) => httpsCallable(fns, name)(data).then((r) => r.data || {});
const $ = (id) => document.getElementById(id);
const MAX_BYTES = 25 * 1024 * 1024;

const el = {
  status: $('ptStatus'), title: $('ptTitle'), file: $('ptFile'),
  list: $('ptList'), empty: $('ptEmpty'),
  fill: $('ptFill'), fillTitle: $('ptFillTitle'), search: $('ptLeadSearch'), lead: $('ptLead'),
  make: $('ptMake'), fillClose: $('ptFillClose'),
  result: $('ptResult'), resultText: $('ptResultText'), openCustomer: $('ptOpenCustomer'),
  makeLink: $('ptMakeLink'), linkBox: $('ptLinkBox'), link: $('ptLink'), copy: $('ptCopy'),
  entries: $('ptEntries'), useRecordName: $('ptUseRecordName'), custom: $('ptCustom'),
};

// Typed per copy -> fillPdfTemplate's entries (functions/pdf-template-logic.js ENTRY_FILLS).
const ENTRY_INPUTS = {
  homeownerName: $('ptHomeowner'), propertyAddress: $('ptAddress'),
  signerName: $('ptSignerName'), signerRole: $('ptSignerRole'), cosignerName: $('ptCosigner'),
  contractPrice: $('ptPrice'), downPayment: $('ptDown'), balanceDue: $('ptBalance'),
  supplements: $('ptSupplements'),
};
let addressFromRecord = '';   // what the address box was last set to from a record
let nameFromRecord = '';      // …and the homeowner box, by its button

let uid = '';
let canShare = false;  // the company's owner, a company_admin or a manager (the server decides)
let templates = [];
let leads = null;      // loaded on first "Fill for a customer"
let fillTemplateId = '';
let made = null;       // { envelopeId, leadId, signerName, secondSignerName }
let copied = false;    // a copy was made from what the form holds now
let customInputs = []; // [{ id, fill, input }] for the template's named boxes

function setStatus(text, bad) {
  el.status.textContent = text || '';
  el.status.classList.toggle('bad', !!bad);
}
function errText(e, fallback) {
  const m = e && e.message ? String(e.message).replace(/^(functions\/)?[a-z-]+:\s*/i, '') : '';
  return m || fallback;
}
function newId() {
  const b = new Uint8Array(12);
  crypto.getRandomValues(b);
  return 'pt' + Array.from(b, (x) => 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'[x % 62]).join('');
}
function leadName(l) {
  return ((((l.firstName || '') + ' ' + (l.lastName || '')).trim()) || l.name || l.customerName || 'Customer');
}
// The address the server prints for this record: same code as propertyAddress in
// functions/pdf-template-logic.js (tests/template-sweep-pdfpage-2026-12-22).
function propertyAddress(lead) {
  const l = lead || {};
  const [street, city, state, zip] = [l.address, l.city, l.state, l.zip].map((v) => String(v == null ? '' : v).trim());
  const stateZip = [state, zip].filter(Boolean).join(' ');
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (street && !city && stateZip && new RegExp('\\b' + esc(state || zip) + '\\b[\\s\\d-]*$', 'i').test(street)) return street;
  if (street && city) {
    // An address already typed with its city (one-line entry) is not repeated.
    // A street named after the city ("12 Newport Ave", Newport) is not that.
    const c = esc(city);
    const after = '[\\s,]+(?:' + (state ? esc(state) + '\\b|' : '') + '(?:[a-z]+\\.?[\\s,]+)?\\d{5}\\b)';
    if (new RegExp('(?:^|[\\s,])' + c + after, 'i').test(street)) return street;
    // Its city, but nothing after it: only the state and zip are added.
    if (new RegExp('(?:,\\s*|^\\S+\\s+\\S+\\s+\\S.*\\s)' + c + '\\s*$', 'i').test(street)) return stateZip ? street + ', ' + stateZip : street;
    if (new RegExp(',\\s*' + c + '\\s*,', 'i').test(street)) return street;
  }
  return [street, city, stateZip].filter(Boolean).join(', ');
}

function node(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

async function save(t, patch, okText) {
  try {
    await call('savePdfTemplate', Object.assign({ templateId: t.id }, patch));
    Object.assign(t, patch);
    setStatus(okText);
  } catch (e) {
    setStatus(errText(e, 'Could not save that change.'), true);
  }
  // The list as saved; offline, what is known here (so a tick that did not save goes back).
  try { await loadTemplates(); } catch (_) { renderTemplates(); }
}

function renderTemplates() {
  // A signature line typed but not saved yet survives the redraw.
  const typed = {};
  el.list.querySelectorAll('.es-input').forEach((i) => { if (i.value !== i.dataset.saved) typed[i.id] = i.value; });
  el.list.textContent = '';
  el.empty.hidden = templates.length > 0;
  templates.forEach((t) => {
    const li = node('li', 'pt-item');
    const head = node('div', 'pt-item-head');
    head.appendChild(node('span', 'pt-item-title', t.title));
    head.appendChild(node('span', 'pt-item-meta',
      `${t.pageCount} page${t.pageCount === 1 ? '' : 's'} · ${t.signerFieldCount} signer field${t.signerFieldCount === 1 ? '' : 's'} · ${t.fillCount} filled in`));
    if (t.replaces === 'contract') head.appendChild(node('span', 'pt-badge', 'Used for Roofing Contract'));
    if (t.shared) head.appendChild(node('span', 'pt-badge', t.mine === false ? 'From your team' : 'Shared with your team'));
    li.appendChild(head);
    const fillBtn = node('button', 'es-apply', 'Fill for a customer');
    fillBtn.type = 'button';
    fillBtn.addEventListener('click', () => openFill(t.id));
    // A teammate's template: fill it in, nothing else.
    if (t.mine === false) {
      const only = node('div', 'pt-row');
      only.appendChild(fillBtn);
      li.appendChild(only);
      el.list.appendChild(li);
      return;
    }

    const sigLabel = node('label', 'pt-label', 'Contractor signature line');
    const sigId = 'ptSig_' + t.id;
    sigLabel.htmlFor = sigId;
    const sig = node('input', 'es-input');
    sig.type = 'text'; sig.id = sigId; sig.maxLength = 120;
    sig.placeholder = 'by Full Name, Title';
    sig.value = sigId in typed ? typed[sigId] : (t.signatory || '');
    sig.dataset.saved = t.signatory || '';
    const sigRow = node('div', 'pt-row');
    const sigSave = node('button', 'es-ghost', 'Save signature line');
    sigSave.type = 'button';
    sigSave.addEventListener('click', () => save(t, { signatory: sig.value }, 'Signature line saved.'));
    sigRow.appendChild(sigSave);
    li.appendChild(sigLabel); li.appendChild(sig); li.appendChild(sigRow);

    const rep = node('label', 'pt-check');
    const repBox = node('input'); repBox.type = 'checkbox'; repBox.checked = t.replaces === 'contract';
    repBox.addEventListener('change', () => save(t, { replaces: repBox.checked ? 'contract' : null },
      repBox.checked ? 'This template now opens from the Roofing Contract row.' : 'The built-in Roofing Contract is back.'));
    rep.appendChild(repBox);
    rep.appendChild(node('span', null, 'Use in place of the built-in Roofing Contract'));
    li.appendChild(rep);

    const canc = node('label', 'pt-check');
    const cancBox = node('input'); cancBox.type = 'checkbox'; cancBox.checked = !!t.cancelFormsIncluded;
    cancBox.addEventListener('change', () => save(t, { cancelFormsIncluded: cancBox.checked }, 'Saved.'));
    canc.appendChild(cancBox);
    canc.appendChild(node('span', null, 'This PDF already has its own Notice of Cancellation pages'));
    li.appendChild(canc);

    if (canShare) {
      const share = node('label', 'pt-check');
      const shareBox = node('input'); shareBox.type = 'checkbox'; shareBox.checked = !!t.shared;
      shareBox.addEventListener('change', () => save(t, { shared: shareBox.checked },
        shareBox.checked ? 'Your team can fill this one in now. Only you can change it.' : 'Only you can see this one now. Copies already made stay with their customers.'));
      share.appendChild(shareBox);
      share.appendChild(node('span', null, 'Share with my team'));
      li.appendChild(share);
    }

    const actions = node('div', 'pt-row');
    const place = node('a', 'es-ghost pt-linkbtn', t.signerFieldCount + t.fillCount ? 'Edit fields' : 'Place fields');
    place.href = '/pro/esign-setup?template=' + encodeURIComponent(t.id);
    actions.appendChild(place); actions.appendChild(fillBtn);
    li.appendChild(actions);
    el.list.appendChild(li);
  });
}

async function loadTemplates() {
  const r = await call('listPdfTemplates', {});
  templates = Array.isArray(r.templates) ? r.templates : [];
  renderTemplates();
}

async function upload(file) {
  if (!file) return;
  const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name || '');
  if (!isPdf) { setStatus('Choose a PDF file.', true); return; }
  if (file.size > MAX_BYTES) { setStatus('That PDF is larger than 25 MB.', true); return; }
  const templateId = newId();
  const sourcePath = `doc-templates/${uid}/${templateId}/template.pdf`;
  const title = el.title.value.trim() || String(file.name || 'Template').replace(/\.pdf$/i, '');
  setStatus('Uploading…');
  try {
    await uploadBytes(storageRef(storage, sourcePath), file, { contentType: 'application/pdf' });
    const r = await call('createPdfTemplate', { templateId, sourcePath, title });
    el.title.value = '';
    setStatus(`Template added (${r.pageCount} page${r.pageCount === 1 ? '' : 's'}). Next, place its fields.`);
    await loadTemplates();
  } catch (e) {
    setStatus(errText(e, 'Could not add that PDF.'), true);
  } finally {
    el.file.value = '';
  }
}

function renderLeads() {
  const q = el.search.value.trim().toLowerCase();
  const picked = el.lead.value;
  el.lead.textContent = '';
  (leads || [])
    .filter((l) => !q || (leadName(l) + ' ' + propertyAddress(l)).toLowerCase().includes(q))
    .slice(0, 200)
    .forEach((l) => {
      const o = node('option', null, propertyAddress(l) ? `${leadName(l)} · ${propertyAddress(l)}` : leadName(l));
      o.value = l.id;
      el.lead.appendChild(o);
    });
  el.lead.value = picked;
}

function selectedLead() {
  return (leads || []).find((l) => l.id === el.lead.value) || null;
}

// Show the boxes this template fills; the signer's name is always asked for
// (the signing link is made out to that person).
function resetEntries(t) {
  const used = new Set(Array.isArray(t.fills) ? t.fills : []);
  if (t.secondSigner) used.add('cosigner_name');
  el.entries.querySelectorAll('.pt-entry').forEach((row) => {
    row.hidden = !(row.dataset.always || used.has(row.dataset.fill));
  });
  Object.values(ENTRY_INPUTS).forEach((i) => { i.value = ''; });
  addressFromRecord = '';
  nameFromRecord = '';
  copied = false;
  renderCustom(Array.isArray(t.customs) ? t.customs : []);
}

// The template's own named boxes, in page order: a line, a paragraph or an
// amount to type, or a box to tick, for this copy only.
function renderCustom(customs) {
  el.custom.textContent = '';
  customInputs = [];
  customs.forEach((c, i) => {
    const id = 'ptCustom_' + i;
    const row = node('div', 'pt-entry');
    let input;
    if (c.fill === 'rep_check') {
      const lab = node('label', 'pt-check');
      input = node('input'); input.type = 'checkbox'; input.id = id;
      lab.appendChild(input);
      lab.appendChild(node('span', null, c.label));
      row.appendChild(lab);
    } else {
      const lab = node('label', 'pt-label', c.label + (c.required ? ' (required)' : ''));
      lab.htmlFor = id;
      if (c.fill === 'custom_paragraph') {
        input = node('textarea', 'es-input pt-textarea'); input.rows = 4; input.maxLength = 3000;
      } else {
        input = node('input', 'es-input'); input.type = 'text'; input.autocomplete = 'off';
        if (c.fill === 'custom_money') { input.inputMode = 'decimal'; input.placeholder = '$0.00'; }
        else input.maxLength = 240;
      }
      input.id = id;
      row.appendChild(lab); row.appendChild(input);
    }
    el.custom.appendChild(row);
    customInputs.push({ id: c.id, fill: c.fill, input });
  });
}

// A new customer fills the address box from their record, unless the rep
// typed their own address. The homeowner box is never filled by itself. Once a
// copy is made, another customer is a new copy: nothing of the last one stays.
function onLeadChange() {
  const l = selectedLead();
  const t = templates.find((x) => x.id === fillTemplateId);
  if (copied && t) resetEntries(t);
  clearResult();
  const name = ENTRY_INPUTS.homeownerName;
  if (nameFromRecord && name.value === nameFromRecord) name.value = '';
  nameFromRecord = '';
  const box = ENTRY_INPUTS.propertyAddress;
  if (box.value.trim() === '' || box.value === addressFromRecord) {
    addressFromRecord = l ? propertyAddress(l) : '';
    box.value = addressFromRecord;
  }
}

function useRecordName() {
  const l = selectedLead();
  if (!l) { setStatus('Pick a customer first.', true); return; }
  ENTRY_INPUTS.homeownerName.value = leadName(l) === 'Customer' ? '' : leadName(l);
  nameFromRecord = ENTRY_INPUTS.homeownerName.value;
  ENTRY_INPUTS.homeownerName.focus();
}

function readEntryInputs() {
  const out = {};
  Object.entries(ENTRY_INPUTS).forEach(([k, i]) => {
    if (!i.closest('.pt-entry').hidden && i.value.trim()) out[k] = i.value;
  });
  const custom = {};
  customInputs.forEach((c) => {
    if (c.fill === 'rep_check') { if (c.input.checked) custom[c.id] = true; }
    else if (c.input.value.trim()) custom[c.id] = c.input.value;
  });
  if (Object.keys(custom).length) out.custom = custom;
  return out;
}

function clearResult() {
  made = null;
  el.result.hidden = true; el.linkBox.hidden = true; el.link.value = '';
}

async function openFill(templateId) {
  const t = templates.find((x) => x.id === templateId);
  if (!t) { setStatus('That template was not found.', true); return; }
  fillTemplateId = templateId;
  clearResult();
  el.fillTitle.textContent = 'Fill for a customer: ' + t.title;
  resetEntries(t);
  el.fill.hidden = false;
  el.fill.scrollIntoView({ block: 'start' });
  if (!leads) {
    setStatus('Loading customers…');
    try {
      const snap = await getDocs(query(collection(db, 'leads'), where('userId', '==', uid)));
      leads = snap.docs.map((d) => Object.assign({ id: d.id }, d.data())).filter((l) => !l.deleted)
        .sort((a, b) => leadName(a).localeCompare(leadName(b)));
      setStatus('');
    } catch (e) {
      setStatus('Could not load your customers.', true);
      leads = null;
      return;
    }
  }
  renderLeads();
}

async function makeCopy() {
  const leadId = el.lead.value;
  if (!fillTemplateId || !leadId) { setStatus('Pick a customer first.', true); return; }
  const entries = readEntryInputs();
  if (!entries.signerName && !entries.homeownerName) {
    setStatus('Type the name of the person who will sign.', true);
    ENTRY_INPUTS.signerName.focus();
    return;
  }
  el.make.disabled = true;
  clearResult();
  setStatus('Making the filled copy…');
  try {
    made = await call('fillPdfTemplate', { templateId: fillTemplateId, leadId, entries });
    copied = true;
    el.resultText.textContent = made.secondSignerName
      ? `Saved on the customer's Documents tab as a draft for ${made.signerName || 'the signer'} and then ${made.secondSignerName} to sign. Nothing was sent. The link is for whoever signs next: after the first signer signs, create the link again for the co-owner.`
      : `Saved on the customer's Documents tab as a draft for ${made.signerName || 'the signer'} to sign. Nothing was sent.`;
    el.openCustomer.href = '/pro/customer.html?id=' + encodeURIComponent(made.leadId) + '#documentsTab';
    el.result.hidden = false; el.linkBox.hidden = true; el.link.value = '';
    setStatus('');
  } catch (e) {
    setStatus(errText(e, 'Could not make the filled copy.'), true);
  } finally {
    el.make.disabled = false;
  }
}

// The link only: sendEmail:false mints it without emailing anyone and
// without starting reminders (functions/esign-envelope.js dispatchToSigner).
async function makeLink() {
  if (!made || !made.envelopeId) return;
  const term = await window.NBDSendTerm.ask({ send: 'Create the link' });   // how long it lasts
  if (!term) return;
  el.makeLink.disabled = true;
  setStatus('Creating the link…');
  try {
    // A customer with a two-option quote: the server asks when it can't tell a contract by the title (two-option-gate.js).
    const send = (more) => call('sendEsignEnvelope', { envelopeId: made.envelopeId, signerName: made.signerName || '', sendEmail: false, validThrough: term.validThrough, ...more });
    const r = await send().catch(async (e) => {
      if (!(e && e.details && e.details.askNotContract)) throw e;
      const ask = window.nbdConfirm || ((m) => Promise.resolve(window.confirm(m.message)));
      if (!(await ask({ title: 'Is this a contract?', message: e.message, confirmText: 'It isn\u2019t, send it', cancelText: 'Don\u2019t send' }))) throw new Error('No link was made.');
      return send({ notContract: true });
    });
    if (!r.link) throw new Error('No link came back.');
    el.link.value = r.link;
    el.linkBox.hidden = false;
    setStatus('');
  } catch (e) {
    setStatus(errText(e, 'Could not create the link.'), true);
  } finally {
    el.makeLink.disabled = false;
  }
}

async function copyLink() {
  if (!el.link.value) return;
  try { await navigator.clipboard.writeText(el.link.value); setStatus('Link copied.'); }
  catch (_) { el.link.select(); setStatus('Select the link and copy it.'); }
}

el.file.addEventListener('change', () => upload(el.file.files && el.file.files[0]));
el.search.addEventListener('input', renderLeads);
el.lead.addEventListener('change', onLeadChange);
el.useRecordName.addEventListener('click', useRecordName);
el.make.addEventListener('click', makeCopy);
el.fillClose.addEventListener('click', () => { el.fill.hidden = true; fillTemplateId = ''; made = null; });
el.makeLink.addEventListener('click', makeLink);
el.copy.addEventListener('click', copyLink);

onAuthStateChanged(auth, async (user) => {
  if (!user) { location.href = '/pro/login?next=' + encodeURIComponent(location.pathname + location.search); return; }
  uid = user.uid;
  try {
    const claims = (await user.getIdTokenResult()).claims || {};
    canShare = claims.role !== 'viewer' && (!claims.companyId || claims.companyId === uid || claims.role === 'company_admin' || claims.role === 'manager');
    await loadTemplates();
    setStatus(templates.length ? '' : 'Add your first template below.');
    const use = new URLSearchParams(location.search).get('use');
    if (use) await openFill(use);
  } catch (e) {
    setStatus(errText(e, 'Could not load your templates.'), true);
  }
});

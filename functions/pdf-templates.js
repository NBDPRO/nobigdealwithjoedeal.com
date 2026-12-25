/**
 * functions/pdf-templates.js — uploaded PDF templates (2026-12-18).
 *
 * A company uploads its own contract PDF as a template, marks on it where the
 * customer's details go (filled in by the server) and where the customer
 * signs, then makes a filled copy for one customer. The copy is an ordinary
 * e-sign envelope DRAFT on that customer (esign-envelope.js), so it shows on
 * the customer's Documents tab and its signing link comes from
 * sendEsignEnvelope with sendEmail:false: a link the rep copies. Nothing here
 * emails or texts anyone.
 *
 * pdfTemplates/{templateId} is server-only (firestore.rules default deny);
 * the PDF sits at doc-templates/{uid}/{templateId}/template.pdf (storage.rules).
 * A template may stand in for the built-in Roofing Contract (replaces:
 * 'contract'); the built-in stays in code, so clearing that brings it back.
 * Shared with the team (2026-12-22, J-055): the template's owner, when they run
 * the company (its owner, a company_admin or a manager), can tick "Share with my
 * team". Teammates then see it and fill copies for their own customers; only its
 * owner edits it, sees its PDF, or uses it in place of the built-in contract.
 * Pure rules: pdf-template-logic.js.
 */
'use strict';

const crypto = require('crypto');
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { logger } = require('firebase-functions/v2');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { getStorage } = require('firebase-admin/storage');

const { callableRateLimit, assertNotViewer } = require('./shared');
const { stampPdf, uprightBox, fitFontSize, readPdfGeometry, validateFields, winAnsiSafe, losesLetters } = require('./esign-stamp');
const ESL = require('./esign-logic');
const { sha256 } = require('./esign-io');
const PT = require('./pdf-template-logic');

const CORS_ORIGINS = [
  'https://nobigdealwithjoedeal.com',
  'https://www.nobigdealwithjoedeal.com',
  'https://nobigdeal-pro.web.app',
];
const OPTS = { region: 'us-central1', cors: CORS_ORIGINS, enforceAppCheck: true };
const MAX_PDF_BYTES = 25 * 1024 * 1024;

function needUid(request) {
  const uid = request.auth && request.auth.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in required');
  return uid;
}

// The caller's company: their claim, or a solo owner's own uid. '' for a former
// owner whose uid is still the company's id after a hand-off (tenant-guard.js).
async function teamOf(request, db) {
  const uid = request.auth.uid, tok = request.auth.token || {};
  if (typeof tok.companyId === 'string' && tok.companyId) return tok.companyId;
  return (await require('./tenant-guard').isGhost(uid, tok, db)) ? '' : uid;
}

async function loadOwnedTemplate(db, templateId, uid, team) {
  if (typeof templateId !== 'string' || !PT.ID_RE.test(templateId)) throw new HttpsError('invalid-argument', 'Bad template id');
  const snap = await db.doc(`pdfTemplates/${templateId}`).get();
  if (!snap.exists) throw new HttpsError('not-found', 'Template not found');
  const t = snap.data() || {};
  // `team` is passed only where a teammate may use a shared template (filling a copy).
  if (t.ownerUid !== uid && !PT.sharedWith(t, team)) throw new HttpsError('permission-denied', 'Not your template');
  if (!PT.isOwnTemplatePath(t.sourcePath, t.ownerUid, templateId)) throw new HttpsError('failed-precondition', 'Template file is not readable');
  return { ref: snap.ref, t };
}

async function download(path) {
  try { const [buf] = await getStorage().bucket().file(path).download(); return buf; }
  catch (e) {
    logger.error('[pdfTemplates] download failed', { path, err: e.message });
    throw new HttpsError('failed-precondition', 'Could not read the stored PDF');
  }
}

// A paragraph fill (the supplements text) is wrapped into its box at the
// largest size that fits, top down; refused when it cannot fit at 6pt.
// card-fee-terms.js arrives with draft PR #3546. Until it is deployed the
// fill adds no card fee page (and so no surcharge can apply to the copy).
function loadCardFeeTerms() {
  try { return require('./card-fee-terms'); }
  catch (e) {
    if (e && e.code === 'MODULE_NOT_FOUND' && /card-fee-terms/.test(String(e.message))) return null;
    throw e;
  }
}

/** What to call a filled box in a message to the rep. */
function fillName(f) {
  return (PT.CUSTOM_FILLS.includes(f.fill) && PT.boxName(f)) || (PT.FILLS[f.fill] || 'text').toLowerCase();
}

/**
 * A fillable PDF's own fields are drawn over the page, so one with a background
 * hid the text (and later the signature) written there, and stayed editable on
 * the signed copy. They become part of the page first. A form pdf-lib cannot
 * flatten is left as it was.
 */
async function flattenOwnFields(bytes) {
  const { PDFDocument } = require('pdf-lib');
  try {
    const pdf = await PDFDocument.load(bytes);
    if (!pdf.catalog.getAcroForm() || !pdf.getForm().getFields().length) return bytes;
    pdf.getForm().flatten();
    // pdf-lib leaves the removed fields listed on their pages; viewers call that damage.
    for (const page of pdf.getPages()) {
      const annots = page.node.Annots();
      for (let i = annots ? annots.size() - 1 : -1; i >= 0; i--) if (!annots.lookup(i)) annots.remove(i);
    }
    return Buffer.from(await pdf.save());
  } catch (e) {
    logger.warn('[fillPdfTemplate] own form fields not flattened', { err: e.message });
    return bytes;
  }
}

/** The first one-line text that overruns its box even at the smallest size, or null. */
async function tooLongLine(bytes, fields, values) {
  const { PDFDocument, StandardFonts } = require('pdf-lib');
  const pdf = await PDFDocument.load(bytes);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const pages = pdf.getPages();
  return fields.find((f) => {
    const text = ((values[f.id] && values[f.id].text) || '').trim();
    if (!text || !pages[f.page]) return false;
    const box = uprightBox(pages[f.page], f);
    return font.widthOfTextAtSize(text, fitFontSize(font, text, box.w, box.h)) > box.w;
  }) || null;
}

async function drawParagraphs(bytes, fields, values) {
  const { PDFDocument, StandardFonts, rgb } = require('pdf-lib');
  const pdf = await PDFDocument.load(bytes);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const pages = pdf.getPages();
  for (const f of fields) {
    const page = pages[f.page];
    const text = (values[f.id] && values[f.id].text) || '';
    if (!page || !text) continue;
    const box = uprightBox(page, f);
    const lay = PT.layoutParagraph(text, box.w - 2, box.h, (l, size) => font.widthOfTextAtSize(l, size), 10);
    if (!lay) throw new HttpsError('invalid-argument', 'The ' + fillName(f) + ' is too long for its box on the template.');
    let y = box.h - lay.size;
    for (const line of lay.lines) {
      if (line) page.drawText(line, { ...box.at(1, y), size: lay.size, font, color: rgb(0.10, 0.10, 0.18), ...box.turn });
      y -= lay.size * 1.2;
    }
  }
  return Buffer.from(await pdf.save());
}

function summary(id, t) {
  const fields = Array.isArray(t.fields) ? t.fields : [];
  const ms = t.updatedAt && t.updatedAt.toMillis ? t.updatedAt.toMillis() : (t.createdAt && t.createdAt.toMillis ? t.createdAt.toMillis() : 0);
  return {
    id, title: t.title || 'Template', pageCount: t.pageCount || 0,
    fillCount: fields.filter((f) => f.fill).length,
    fills: PT.fillsUsed(fields),
    // The template's own named boxes (typed or ticked per copy) and whether
    // a co-owner signs too: the fill form asks for exactly these.
    customs: PT.customBoxes(fields),
    secondSigner: PT.hasSecondSigner(fields),
    signerFieldCount: fields.filter((f) => !f.fill).length,
    signatory: t.signatory || '', replaces: t.replaces || null,
    cancelFormsIncluded: t.cancelFormsIncluded === true, shared: t.shared === true, mine: true, updatedAtMs: ms,
  };
}

// createPdfTemplate — register a PDF the rep already uploaded to their own
// doc-templates/ prefix. Geometry and digest are read server-side.
exports.createPdfTemplate = onCall(Object.assign({ timeoutSeconds: 60, memory: '512MiB' }, OPTS), async (request) => {
  const uid = needUid(request);
  assertNotViewer(request.auth.token);
  await callableRateLimit(request, 'createPdfTemplate', 10, 60_000);
  const { templateId, sourcePath, title } = request.data || {};
  if (typeof templateId !== 'string' || !PT.ID_RE.test(templateId)) throw new HttpsError('invalid-argument', 'Bad template id');
  if (!PT.isOwnTemplatePath(sourcePath, uid, templateId)) throw new HttpsError('permission-denied', 'Template path is not readable');
  const db = getFirestore();
  if ((await db.doc(`pdfTemplates/${templateId}`).get()).exists) throw new HttpsError('already-exists', 'Template already exists');
  try {
    const [meta] = await getStorage().bucket().file(sourcePath).getMetadata();
    if (Number(meta.size) > MAX_PDF_BYTES) throw new HttpsError('invalid-argument', 'PDF is larger than 25 MB');
  } catch (e) {
    if (e instanceof HttpsError) throw e;
    throw new HttpsError('failed-precondition', 'Could not read the uploaded PDF');
  }
  const buf = await download(sourcePath);
  if (buf.slice(0, 5).toString() !== '%PDF-') throw new HttpsError('invalid-argument', 'That file is not a PDF');
  let pages;
  try { pages = await readPdfGeometry(buf); }
  catch (e) {
    throw new HttpsError('invalid-argument', /encrypt/i.test(e.message || '')
      ? 'That PDF is password-protected. Remove the password and re-upload.'
      : 'That PDF could not be read. It may be corrupt.');
  }
  if (!pages.length || pages.length > 100) throw new HttpsError('invalid-argument', 'A template must have 1 to 100 pages');
  const tok = request.auth.token || {};
  await db.doc(`pdfTemplates/${templateId}`).set({
    ownerUid: uid,
    companyId: typeof tok.companyId === 'string' ? tok.companyId : uid,
    title: (typeof title === 'string' ? title : '').trim().slice(0, 200) || 'Template',
    sourcePath, sourceSha256: sha256(buf), sourceBytes: buf.length,
    pages, pageCount: pages.length,
    fields: [], signatory: '', replaces: null, cancelFormsIncluded: false,
    createdAt: FieldValue.serverTimestamp(),
  });
  return { templateId, pageCount: pages.length };
});

// savePdfTemplate — layout, name, contractor signature line, and whether it
// stands in for the built-in Roofing Contract (only one template at a time).
exports.savePdfTemplate = onCall(Object.assign({ timeoutSeconds: 30, memory: '256MiB' }, OPTS), async (request) => {
  const uid = needUid(request);
  assertNotViewer(request.auth.token);
  await callableRateLimit(request, 'savePdfTemplate', 60, 60_000);
  const d = request.data || {};
  const db = getFirestore();
  const { ref, t } = await loadOwnedTemplate(db, d.templateId, uid);
  const patch = { updatedAt: FieldValue.serverTimestamp() };
  if (d.fields !== undefined) {
    try {
      validateFields(d.fields, t.pageCount || (t.pages || []).length);
      patch.fields = PT.sanitizeTemplateFields(d.fields);
    } catch (e) { throw new HttpsError('invalid-argument', e.message); }
  }
  if (typeof d.title === 'string' && d.title.trim()) patch.title = d.title.trim().slice(0, 200);
  if (d.signatory !== undefined) {
    const s = PT.cleanSignatory(d.signatory);
    if (typeof d.signatory === 'string' && d.signatory.trim() && !s) throw new HttpsError('invalid-argument', 'The signature line is longer than 120 characters');
    patch.signatory = s;
  }
  if (typeof d.cancelFormsIncluded === 'boolean') patch.cancelFormsIncluded = d.cancelFormsIncluded;
  if (d.shared === true || t.shared === true) {
    const team = await teamOf(request, db);
    if (d.shared === true) {
      if (!PT.canShare(uid, request.auth.token, team)) throw new HttpsError('permission-denied', 'Only the company owner, an admin or a manager can share a template with the team.');
      patch.companyId = team;
      patch.shared = true;
    } else if (t.companyId !== team) {
      // Someone who left the company can't change what its team is still filling in.
      patch.shared = false;
    }
  }
  if (d.shared === false) patch.shared = false;
  if (d.replaces !== undefined) {
    if (d.replaces !== null && !PT.REPLACEABLE.includes(d.replaces)) throw new HttpsError('invalid-argument', 'That built-in cannot be replaced');
    patch.replaces = d.replaces;
  }
  if (patch.replaces) {
    const others = await db.collection('pdfTemplates').where('ownerUid', '==', uid).where('replaces', '==', patch.replaces).get();
    const batch = db.batch();
    others.docs.forEach((o) => { if (o.id !== ref.id) batch.set(o.ref, { replaces: null, updatedAt: FieldValue.serverTimestamp() }, { merge: true }); });
    batch.set(ref, patch, { merge: true });
    await batch.commit();
  } else {
    await ref.set(patch, { merge: true });
  }
  return { ok: true, template: summary(ref.id, Object.assign({}, t, patch, { updatedAt: null })) };
});

exports.listPdfTemplates = onCall(Object.assign({ timeoutSeconds: 30, memory: '256MiB' }, OPTS), async (request) => {
  const uid = needUid(request);
  await callableRateLimit(request, 'listPdfTemplates', 60, 60_000);
  const db = getFirestore();
  const [snap, team] = await Promise.all([db.collection('pdfTemplates').where('ownerUid', '==', uid).get(), teamOf(request, db)]);
  const rows = snap.docs.map((s) => summary(s.id, s.data() || {}));
  if (team) {
    const shared = await db.collection('pdfTemplates').where('companyId', '==', team).where('shared', '==', true).get();
    shared.docs.forEach((s) => {
      const t = s.data() || {};
      // A teammate's template never takes over this person's Roofing Contract row.
      if (t.ownerUid !== uid && PT.sharedWith(t, team)) rows.push(Object.assign(summary(s.id, t), { mine: false, replaces: null }));
    });
  }
  rows.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  return { templates: rows };
});

// The bytes go through this callable (as getEsignEnvelopeForOwner does) so no
// permanent download token is ever minted for the template.
exports.getPdfTemplateForOwner = onCall(Object.assign({ timeoutSeconds: 60, memory: '512MiB' }, OPTS), async (request) => {
  const uid = needUid(request);
  await callableRateLimit(request, 'getPdfTemplateForOwner', 30, 60_000);
  const db = getFirestore();
  const { t } = await loadOwnedTemplate(db, (request.data || {}).templateId, uid);
  const buf = await download(t.sourcePath);
  return Object.assign(summary(request.data.templateId, t), { fields: t.fields || [], pages: t.pages || [], pdf: buf.toString('base64') });
});

// fillPdfTemplate — one customer's filled copy, saved on that customer as an
// e-sign envelope draft. No link is made and nothing is sent here.
exports.fillPdfTemplate = onCall(Object.assign({ timeoutSeconds: 120, memory: '1GiB' }, OPTS), async (request) => {
  const uid = needUid(request);
  assertNotViewer(request.auth.token);
  await callableRateLimit(request, 'fillPdfTemplate', 20, 60_000);
  const { templateId, leadId } = request.data || {};
  if (typeof leadId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(leadId)) throw new HttpsError('invalid-argument', 'Bad lead id');
  const db = getFirestore();
  const { t } = await loadOwnedTemplate(db, templateId, uid, await teamOf(request, db));
  const leadSnap = await db.doc(`leads/${leadId}`).get();
  if (!leadSnap.exists) throw new HttpsError('not-found', 'Customer not found');
  const lead = leadSnap.data() || {};
  if (lead.userId !== uid && !ESL.staffOfRecord(request.auth.token, lead)) throw new HttpsError('permission-denied', 'Not your customer');

  const tenantKey = lead.companyId || lead.userId;
  // A shared template belongs to one company; its copies stay on that company's customers.
  if (t.ownerUid !== uid && tenantKey !== t.companyId) throw new HttpsError('permission-denied', 'That template belongs to another company.');
  let profile = {};
  try { const cp = await db.doc(`companyProfile/${tenantKey}`).get(); profile = cp.exists ? (cp.data() || {}) : {}; }
  catch (e) { logger.warn('[fillPdfTemplate] profile read failed', { err: e.message }); }
  const brand = profile.brand || {};
  const companyName = brand.legalName || profile.legalName || profile.companyName || '';

  // Names, money and the supplements paragraph are what the rep typed for
  // THIS copy; the homeowner never defaults to the record's name.
  const entries = (request.data || {}).entries || {};
  const typed = PT.readEntries(entries);
  if (typed.error) throw new HttpsError('invalid-argument', typed.error);
  const custom = PT.readCustom(t.fields, entries.custom);
  if (custom.error) throw new HttpsError('invalid-argument', custom.error);
  const signer = PT.signerOf(typed.values);
  const signerName = signer.name;
  if (!signerName) throw new HttpsError('invalid-argument', 'Type the name of the person who will sign.');
  const plan = PT.planFill(t, lead, { companyName, timeZone: profile.timezone || profile.timeZone, typed: typed.values, custom: custom.values });
  if (plan.missing.length || custom.missing.length) throw new HttpsError('failed-precondition', PT.describeMissing(plan.missing, custom.missing));
  if (!plan.signerFields.some((f) => f.required !== false && (f.type === 'signature' || f.type === 'initials'))) {
    throw new HttpsError('failed-precondition', 'Mark where the customer signs on the template before making a copy.');
  }
  // A co-owner makes it two signers, each signing only their own boxes, in turn.
  let signers = null;
  if (plan.secondSigner) {
    try {
      signers = ESL.sanitizeSignerInput(PT.signersOf(typed.values, true), { requireEmail: false });
      ESL.validateSignerLayout({ fields: plan.signerFields, signers });
    } catch (e) {
      throw new HttpsError('failed-precondition', 'Mark where the co-owner signs on the template (a required signature for the co-owner) before making a copy for two signers.');
    }
  }

  // Fail closed like createEsignEnvelope (flag docEvidenceFoundation).
  const DE = require('./doc-evidence');
  const gateOn = (await DE.flagForGate(db, uid, HttpsError)) || (lead.userId && lead.userId !== uid ? await DE.flagForGate(db, lead.userId, HttpsError) : false);
  if (gateOn) {
    const gaps = DE.serverContractGaps({ type: 'work_authorization', lead, profile, tenantKey, KyLaw: require('./ky-insurance-law'), html: '' });
    if (gaps.length) throw new HttpsError('failed-precondition', DE.describeGaps(gaps));
  }

  // A name with letters missing (or gone) is not that person's name.
  const lost = plan.filled.find((f) => losesLetters(plan.values[f.id].text));
  if (lost) throw new HttpsError('invalid-argument', 'The ' + fillName(lost) + ' has letters this PDF can\'t print. Type it in English letters.');

  const src = await flattenOwnFields(await download(t.sourcePath));
  const values = {};
  Object.keys(plan.values).forEach((k) => {
    values[k] = plan.values[k].checked === true ? { checked: true } : { text: winAnsiSafe(plan.values[k].text) };
  });
  const isPara = (f) => PT.PARAGRAPH_FILLS.includes(f.fill);
  const lines = plan.filled.filter((f) => !isPara(f));
  let out, over;
  try {
    over = await tooLongLine(src, lines, values);
    if (!over) out = await stampPdf(src, lines, values);
  } catch (e) {
    logger.error('[fillPdfTemplate] stamp failed', { templateId, err: e.message });
    throw new HttpsError('internal', 'Could not fill the template');
  }
  if (over) throw new HttpsError('invalid-argument', 'The ' + fillName(over) + ' is too long for its box on the template.');
  let bytes = Buffer.from(out.bytes);
  const paras = plan.filled.filter(isPara);
  if (paras.length) bytes = await drawParagraphs(bytes, paras, values);
  const fee = await PT.withCardFeeAddendum(bytes, {
    CFT: loadCardFeeTerms(), DE, KyLaw: require('./ky-insurance-law'), lead, profile, tenantKey, winAnsiSafe,
  });
  bytes = fee.bytes;
  const addendum = fee.addendum;
  const envelopeId = 'tpl' + crypto.randomBytes(15).toString('base64url');
  const sourcePath = `esign/${uid}/${leadId}/${envelopeId}/source.pdf`;
  await getStorage().bucket().file(sourcePath).save(bytes, { contentType: 'application/pdf', resumable: false });
  const pages = await readPdfGeometry(bytes);
  await db.doc(`esign_envelopes/${envelopeId}`).set({
    ownerUid: uid,
    companyId: lead.companyId || null,
    companyName,
    leadId,
    title: t.title || 'Document',
    sourcePath, sourceSha256: sha256(bytes), sourceBytes: bytes.length,
    pages, pageCount: pages.length,
    fields: plan.signerFields.concat(addendum ? [addendum.field] : []),
    ...(addendum ? { cardFeeTerms: addendum.cardFeeTerms } : {}),
    // No email on purpose: the rep copies the link and shares it themselves.
    signerName,
    signerRole: signer.role,
    signerEmail: null,
    ...(signers ? { signers } : {}),
    cancelFormsIncluded: t.cancelFormsIncluded === true,
    templateId,
    templateSha256: t.sourceSha256 || null,
    status: 'draft',
    createdAt: FieldValue.serverTimestamp(),
    audit: [{ event: 'created', at: Date.now(), by: uid, fromTemplate: templateId }],
  });
  logger.info('[fillPdfTemplate] copy made', { templateId, leadId, envelopeId });
  return { envelopeId, leadId, title: t.title || 'Document', signerName, secondSignerName: signers ? signers[1].name : '' };
});

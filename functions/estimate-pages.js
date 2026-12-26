/**
 * functions/estimate-pages.js — a company's own pages around its estimate
 * (2026-12-22, J-055, flag templateBuilder).
 *
 * renderPdf calls this only when the caller asks for the company's pages. The
 * estimate is rendered by the same code and the same payload as without them:
 * nothing here reads or changes a price, and the copy a homeowner signs
 * (sendEstimateEnvelope, estimate-esign-pdf.js) never carries these pages.
 *
 *   prepare()  reads the company's saved list and the pages it names, and refuses
 *              one that can't ride along, in words the rep can act on
 *   build()    renders each page, puts them in order and numbers them
 *
 * What is trusted: the list, the templates and the PDFs come from the company's
 * own records, read here. The caller sends only what to leave out this time, the
 * customer's details and the addresses of the photos picked, and those photos
 * must live in our own storage.
 */
'use strict';

const B = require('./template-builder-core');
const P = require('./estimate-pages-core');
const PT = require('./pdf-template-logic');
const { scanText } = require('./claim-wording-filter');

const MAX_PDF_BYTES = 25 * 1024 * 1024;
const MAX_PDF_PAGES = 40;

const refuse = (HttpsError, message) => new HttpsError('failed-precondition', message);

/** Photos only from our own bucket, whichever of Google's addresses it is written with. */
function photoAllowed(bucketName) {
  const b = String(bucketName || '').replace(/[^a-z0-9.-]/gi, '');
  const starts = [`https://firebasestorage.googleapis.com/v0/b/${b}/o/`, `https://storage.googleapis.com/${b}/`, `https://${b}/`];
  return (src) => !!b && src.length < 2000 && !/[\s"'<>\\]/.test(src) && starts.some((s) => src.startsWith(s));
}

/**
 * → null (print the plain estimate) or { plan, pages: { id → { html } | { pdf: Buffer } } }.
 * deps: { db, bucket, HttpsError }. company: render-pdf.js resolveDocCompany's answer.
 */
async function prepare(request, companyId, company, deps) {
  const { db, bucket, HttpsError } = deps;
  const ask = request && typeof request === 'object' ? request : {};
  const formats = db.collection('companies').doc(String(companyId)).collection('docFormats');
  const snap = await formats.doc(P.DOC_ID).get();
  const saved = snap.exists ? (snap.data() || {}) : null;
  if (!saved || saved.kind !== P.KIND || saved.status === 'archived') return null;

  const ok = photoAllowed(bucket.name);
  const photos = (Array.isArray(ask.photos) ? ask.photos : []).map((p) => String((p && p.url) || p || '')).filter(ok).slice(0, P.MAX.photos);
  const plan = P.plan(saved.blocks, { skip: ask.skip, photoCount: photos.length });
  if (!plan) return null;

  // The company's chrome as the estimate itself prints it: a company with no saved
  // name gets no name, never another company's.
  const brand = {
    legalName: company.footerName || '', displayName: company.footerName || '', tagline: company.brandTag || '',
    colors: company.colors || {}, contact: { phone: company.phone || '', email: company.email || '' }, affiliates: company.affiliates || [],
  };
  const details = B.buildDetails({ customer: ask.customer, brand, today: B.dateText(ask.today), userName: ask.userName });
  const draw = (template) => {
    const t = B.sanitizeTemplate(template);
    t.look = Object.assign({}, t.look, { showFooter: false });        // the estimate's running footer is on every page
    return { t, html: (answers) => B.render(t, { brand, logoSrc: company.logoUrl || '', answers, photoOk: ok }).replace('</style>', '@media print{@page{size:letter;margin:14mm 18mm 22mm}}</style>') };
  };

  const pages = {};
  let pdfPages = 0;
  for (const p of plan.before.concat(plan.after)) {
    if (p.type === 'photos') {
      const blocks = [];
      for (let i = 0; i < photos.length; i += B.MAX.slots) blocks.push({ id: 'ph' + i, type: 'photos', columns: 2, slots: B.MAX.slots });
      const d = draw({ name: p.title, look: { showDate: false }, blocks });
      const byBlock = {};
      d.t.blocks.forEach((b, i) => { byBlock[b.id] = photos.slice(i * B.MAX.slots, (i + 1) * B.MAX.slots).map((src) => ({ src })); });
      pages[p.id] = { html: d.html(Object.assign(B.startAnswers(d.t, details), { photos: byBlock })) };
    } else if (p.type === 'template') {
      const s = await formats.doc(p.ref).get(), row = s.exists ? (s.data() || {}) : null;
      if (!row || row.kind !== 'template' || row.status === 'archived') throw refuse(HttpsError, `“${p.title}” isn’t in your templates any more. Take it off your estimate pages, or bring it back.`);
      const d = draw(row), answers = B.startAnswers(d.t, details);
      if (d.t.blocks.some((b) => b.type === 'signatures' && b.labels.length)) throw refuse(HttpsError, `“${d.t.name}” has signature lines, and the estimate already has its own place to sign. Take them out to use it here.`);
      const stop = B.findProblems(d.t, null, { claimScan: scanText }).find((x) => x.level === 'stop');
      if (stop) throw refuse(HttpsError, `“${d.t.name}” can’t print yet: ${stop.message}`);
      pages[p.id] = { html: d.html(answers) };
    } else {
      const s = await db.doc(`pdfTemplates/${p.ref}`).get(), t = s.exists ? (s.data() || {}) : null;
      if (!PT.sharedWith(t, String(companyId)) || !PT.isOwnTemplatePath(t.sourcePath, t.ownerUid, p.ref)) throw refuse(HttpsError, `“${p.title}” isn’t shared with your team any more. Share it in PDF Templates, or take it off your estimate pages.`);
      if ((t.fields || []).length) throw refuse(HttpsError, `“${p.title}” has boxes to fill in or sign, so it can’t ride along with an estimate. Send it on its own from PDF Templates.`);
      pdfPages += Number(t.pageCount) || 1;
      if (pdfPages > MAX_PDF_PAGES) throw refuse(HttpsError, `Your PDFs add up to more than ${MAX_PDF_PAGES} pages. Leave one out.`);
      const file = bucket.file(t.sourcePath);
      const [meta] = await file.getMetadata();
      if (Number(meta.size) > MAX_PDF_BYTES) throw refuse(HttpsError, `“${p.title}” is too big to put in an estimate.`);
      pages[p.id] = { pdf: (await file.download())[0] };
    }
  }
  return { plan, pages };
}

// The estimate printed in two parts, so pages can sit between its cover and its
// numbers. Styles only: the template and the payload are the ones it always uses.
const PART_CSS = {
  cover: 'main>*:not(.cover-v2),.doc-band-bottom{display:none!important}',
  body: '.cover-v2{display:none!important}.cover-v2+section{break-before:auto!important;page-break-before:auto!important}',
};
// When the cover is printed on its own, it already carries the letterhead.
PART_CSS.rest = PART_CSS.body + '.doc-band-top{display:none!important}';

/**
 * → Buffer. deps: { renderEstimate(partCss) → Buffer, renderHtml(html) → Buffer,
 * pdfLib }. Pages of the company's own PDFs are left exactly as they are.
 */
async function build(prepared, deps) {
  const { plan, pages } = prepared, { renderEstimate, renderHtml, pdfLib } = deps;
  const split = !plan.cover || plan.before.length > 0;
  const files = {};
  files.estimate = await renderEstimate(!split ? '' : plan.cover ? PART_CSS.rest : PART_CSS.body);
  if (split && plan.cover) files.cover = await renderEstimate(PART_CSS.cover);
  const list = plan.before.concat(plan.after);
  await Promise.all(list.map(async (p) => { files[p.id] = pages[p.id].pdf || await renderHtml(pages[p.id].html); }));

  const order = (files.cover ? ['cover'] : []).concat(plan.before.map((p) => p.id), 'estimate', plan.after.map((p) => p.id));
  return join(order.map((id) => ({ bytes: files[id], own: !!(pages[id] && pages[id].pdf) })), pdfLib);
}

/** [{ bytes, own }] in order → one PDF Buffer. own = the company's own PDF, left exactly as it is. */
async function join(parts, pdfLib) {
  const { PDFDocument, StandardFonts, rgb } = pdfLib;
  const out = await PDFDocument.create(), mine = [];
  for (const part of parts) {
    const src = await PDFDocument.load(part.bytes, { ignoreEncryption: true });
    const copied = await out.copyPages(src, src.getPageIndices());
    copied.forEach((page) => { out.addPage(page); mine.push(!part.own); });
  }
  // One run of page numbers across everything, where the estimate prints its own.
  const font = await out.embedFont(StandardFonts.Helvetica), size = 7.5, right = 18 * 72 / 25.4;
  out.getPages().forEach((page, i, all) => {
    if (!mine[i]) return;
    const label = `Page ${i + 1} of ${all.length}`;
    page.drawText(label, { x: page.getWidth() - right - font.widthOfTextAtSize(label, size), y: 17.2, size, font, color: rgb(0.353, 0.392, 0.447) });
  });
  return Buffer.from(await out.save());
}

module.exports = { prepare, build, join, photoAllowed, PART_CSS };

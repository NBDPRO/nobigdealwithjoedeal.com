/**
 * functions/job-packet.js: the paid-job packet (2026-12-26, J-056). One PDF for
 * a customer who has paid in full: a cover, the receipt for the whole job, the
 * warranty certificate and the job photos.
 *
 * renderPdf calls this for template 'packet'. Each part is the paper it always
 * is: receipt.hbs, warranty.hbs and photoReport.hbs are used unchanged, so a
 * wording change in one of them reaches the packet by itself.
 *
 *   money()    reads the invoices, says why there is no packet yet (in words the
 *              rep can act on), or gives the receipt's figures. Pure.
 *   prepare()  checks who is asking, loads the records, builds every payload
 *   build()    prints the parts and joins them under one run of page numbers
 *
 * What is trusted: the customer, the invoices and the payments are read here,
 * never taken from the caller. The caller sends the certificate's wording (the
 * certificate has always been worded on the page, warranty-cert.js) and which
 * photos to use. Nothing about a claim, the job type or the damage type goes on
 * this paper: only the fields named below are copied. Nothing is sent or filed.
 */
'use strict';

const crypto = require('crypto');
const PIF = require('./paid-in-full');
const { owedDollarsOf } = require('./invoice-owed');
const { reversalPairs } = require('./reversal-pairs');
const { cleanText } = require('./claim-wording-filter');
const { signedTotalCents, changeOrderPlan } = require('./customer-estimate-rows');
const { photoAllowed, join } = require('./estimate-pages');
const { fmtDate, footedInvoice, PREPARED_BY, METHOD_LABEL } = require('./money-paper-logic');

const MAX_PHOTOS = 24, MAX_LINES = 8;
const MAX_SHARED = 500;   // with photo numbers on: the job's whole shared set, none dropped
const DEAD = { void: 1, voided: 1, cancelled: 1, canceled: 1, uncollectible: 1 };
const DEAD_REFUND = { failed: 1, canceled: 1, cancelled: 1, won: 1 };

const cents = (v) => Math.round((Number(v) || 0) * 100);
const tag = (v) => String(v == null ? '' : v).trim().toLowerCase();
const text = (v, max) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max || 200);
const dollars = (c) => '$' + (c / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
function ms(t) {
  if (!t) return 0;
  if (typeof t.toMillis === 'function') return t.toMillis();
  if (t instanceof Date) return t.getTime();
  if (typeof t.seconds === 'number') return t.seconds * 1000;
  if (typeof t === 'number') return t;
  const n = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(t) ? t + 'T12:00:00Z' : t);
  return Number.isFinite(n) ? n : 0;
}
const numberOf = (inv) => text(inv.invoiceNumber || (inv.paper && inv.paper.invoice && inv.paper.invoice.instanceId) || inv.externalNumber || inv.stripeInvoiceNumber, 40);
const nameInv = (inv) => (numberOf(inv) ? 'Invoice ' + numberOf(inv) : 'An invoice');

/** What was paid on one invoice, newest rules first: a reversed payment and its reversal are neither. */
function paymentsOf(inv) {
  const pays = Array.isArray(inv.payments) ? inv.payments : [];
  const pairs = reversalPairs(pays), gone = new Set([...pairs.keys(), ...pairs.values()]);
  const out = pays.map((p, i) => (p && !gone.has(i) && cents(p.amount) ? {
    cents: cents(p.amount), at: ms(p.at || p.date), method: METHOD_LABEL[tag(p.method)] || 'Payment',
    // A check number is worth printing; the card processor's own ids are not.
    reference: p.reference && !/^[a-z]{2,6}_/.test(String(p.reference)) ? text(p.reference, 40) : '',
  } : null)).filter(Boolean);
  const listed = out.reduce((s, p) => s + p.cents, 0);
  // Marked paid with no payment list (or one that starts late): the invoice's own paid figure is the money.
  const known = Math.max(cents(inv.amountPaid), !pays.length && tag(inv.status) === 'paid' ? cents(inv.total) : 0);
  if (known > listed) out.unshift({ cents: known - listed, at: pays.length ? 0 : ms(inv.paidAt), method: 'Payment', reference: '' });
  return out;
}

/** A linked outside invoice that is a second copy of a CRM one, by number (docs/pro/js/external-invoice.js). */
function secondCopies(invoices) {
  const key = (v) => String(v || '').trim().toUpperCase().replace(/^#|\s+/g, ''), seen = new Set(), out = new Set();
  invoices.filter((i) => i.source !== 'external').forEach((i) => [i.invoiceNumber, i.nbdInvoiceNumber, i.stripeInvoiceNumber, numberOf(i)].forEach((n) => key(n) && seen.add(key(n))));
  invoices.filter((i) => i.source === 'external').forEach((i) => { const k = key(i.externalNumber || i.invoiceNumber); if (!k) return; if (seen.has(k)) out.add(i); seen.add(k); });
  return out;
}

/** The job's signed estimate: the primary one, else the newest. */
function signedOf(estimates, lead) {
  const hit = estimates.map((e) => ({ e, cents: signedTotalCents(e) })).filter((x) => x.cents > 0)
    .sort((a, b) => ms(b.e.signedAt || b.e.createdAt) - ms(a.e.signedAt || a.e.createdAt));
  return hit.find((x) => x.e.id === lead.primaryEstimateId) || hit[0] || null;
}

/**
 * { lead, leadId, jobs, estimates, invoices, jobId } → { refuse } or
 * { jobId, estimateId, totalCents, paidCents, payments, credits, invoiceNumbers, receiptNumber, warnings }.
 * All cents.
 */
function money(d) {
  const lead = d.lead || {}, no = (refuse) => ({ refuse });
  const jobs = (d.jobs || []).filter((j) => j && j.deleted !== true), many = jobs.length > 1;
  const known = new Set(jobs.map((j) => j.id));
  const ests = (d.estimates || []).filter((e) => e && e.deleted !== true && !e.deletedAt);
  let list = PIF.invoicesForLead(d.invoices, lead, d.leadId, null).filter((i) => !i.deletedAt && !DEAD[tag(i.status)]);
  const copies = secondCopies(list);
  list = list.filter((i) => !copies.has(i));

  // Which job: an invoice's own, else the job of the estimate it was made from.
  const estJob = {};
  ests.forEach((e) => { if (known.has(e.jobId)) estJob[e.id] = e.jobId; });
  list.forEach((i) => { if (known.has(i.jobId) && i.estimateId && !estJob[i.estimateId]) estJob[i.estimateId] = i.jobId; });
  const jobOf = (i) => (known.has(i.jobId) ? i.jobId : estJob[i.estimateId] || '');
  if (many && !known.has(d.jobId)) return no('This customer has more than one job. Pick the job first.');
  const jobId = many ? d.jobId : (jobs[0] ? jobs[0].id : '');
  const mineEst = ests.filter((e) => !many || estJob[e.id] === jobId);
  const signed = signedOf(mineEst, lead), warnings = [];
  const loose = many ? list.filter((i) => !jobOf(i) && tag(i.status) !== 'draft') : [];
  if (loose.length) return no(`${nameInv(loose[0])} isn’t tied to one of this customer’s jobs, so the job’s total can’t be worked out.`);
  list = list.filter((i) => {
    if (many) return jobOf(i) === jobId;
    // A paid invoice from before this job was signed belongs to an earlier job (the job-billing rule).
    const earlier = signed && !jobOf(i) && i.estimateId !== signed.e.id && tag(i.status) === 'paid' && ms(i.createdAt) && ms(i.createdAt) < ms(signed.e.createdAt);
    if (earlier) warnings.push(`${nameInv(i)} was paid before this job was signed, so it’s left out.`);
    return !earlier;
  });

  const drafts = list.filter((i) => tag(i.status) === 'draft' || (tag(i.status) === 'sending' && !i.sentAt));
  if (drafts.some((i) => paymentsOf(i).length)) return no('A draft invoice has a payment on it. Send it or fix it first.');
  if (drafts.length) warnings.push(`${drafts.length} draft invoice${drafts.length > 1 ? 's aren’t' : ' isn’t'} counted. Send or delete ${drafts.length > 1 ? 'them' : 'it'} if the job isn’t finished.`);
  list = list.filter((i) => !drafts.includes(i));
  if (!list.length) return no('There’s no sent invoice on this job yet, so there’s no payment to put on a receipt.');

  for (const i of list) {
    const p = i.achPending;
    if (p && typeof p === 'object' && Number(p.amountCents) > 0) return no(`A bank payment of ${dollars(Math.round(Number(p.amountCents)))} is still clearing. Make the packet once it clears.`);
    if (owedDollarsOf(i) > 0) return no(`${dollars(cents(owedDollarsOf(i)))} is still owed on ${nameInv(i).replace(/^An/, 'an')}. The packet is for a job that’s paid in full.`);
    if (tag(i.status) !== 'paid') return no(`${nameInv(i)} isn’t marked paid yet.`);
    if ((Array.isArray(i.refunds) ? i.refunds : []).some((r) => r && cents(r.amount) > 0 && !DEAD_REFUND[tag(r.status)]) || paymentsOf(i).some((x) => x.cents < 0)) {
      return no(`${nameInv(i)} has a refund or a correction on it, so a paid-in-full receipt wouldn’t add up. Use the invoice’s own papers.`);
    }
    const paid = paymentsOf(i).reduce((s, x) => s + x.cents, 0);
    if (paid < cents(i.total)) return no(`${nameInv(i)} is marked paid, but its payments add up to ${dollars(paid)} of ${dollars(cents(i.total))}. Record the missing payment first.`);
  }
  const why = list.map((i) => PIF.invoiceSettlesJob(i, many ? Object.assign({}, lead, { jobValue: 0 }) : lead, list));
  if (!why.some((w) => w.settles)) {
    const short = why.find((w) => w.reason === 'short_of_job_value');
    return no(short ? `The invoices add up to ${dollars(short.collectedCents)}, and the job’s value is ${dollars(short.jobValueCents)}. Send the rest, or correct the job’s value.`
      : 'Only the deposit has been invoiced so far. The packet is for a job that’s paid in full.');
  }

  // A final invoice takes the deposit off, and the deposit has its own invoice, so
  // the invoices add up to the job. A credit whose invoice isn't here goes back on.
  let totalCents = 0; const credits = [];
  list.forEach((i) => {
    totalCents += cents(i.total);
    ((footedInvoice(i) || {}).credits || []).forEach((c) => {
      const id = (/ \(invoice ([^)]*)\)$/.exec(c.label) || [])[1];
      if (id && list.some((o) => o !== i && String(o.id || '').startsWith(id))) return;
      totalCents += cents(c.amountAbs);
      credits.push({ label: text(c.label.replace(/ \(invoice [^)]*\)$/, ''), 80), cents: cents(c.amountAbs) });
    });
  });
  const payments = [].concat(...list.map(paymentsOf)).sort((a, b) => a.at - b.at);
  const paidCents = payments.reduce((s, p) => s + p.cents, 0);
  if (!(totalCents > 0) || !payments.length) return no('There’s no payment on this job to put on a receipt.');

  const sold = signed && signed.cents + changeOrderPlan(lead, { est: signed.e, jobs }).cents;
  if (sold && sold !== totalCents) warnings.push(`The signed estimate${sold === signed.cents ? '' : ' with its change orders'} is ${dollars(sold)} and the invoices add up to ${dollars(totalCents)}. Check that before you hand this over.`);
  const est = list.map((i) => mineEst.find((e) => e.id === i.estimateId)).filter(Boolean)[0] || (signed && signed.e) || null;
  const last = list.slice().sort((a, b) => ms(b.paidAt) - ms(a.paidAt))[0];
  return { jobId, estimateId: est ? est.id : '', totalCents, paidCents, payments, credits,
    invoiceNumbers: list.map(numberOf).filter(Boolean), receiptNumber: text(last.paper && last.paper.receipt && last.paper.receipt.instanceId, 40), warnings };
}

/** The receipt.hbs payload for the whole job. */
function receipt(m, who, nowMs) {
  const last = m.payments[m.payments.length - 1], before = m.payments.slice(0, -1);
  const shown = before.length > MAX_LINES ? [] : before;
  return {
    docNumber: m.receiptNumber, coverTagline: 'Paid<br>in full.', coverSub: '', preparedFor: who.preparedFor, preparedBy: who.preparedBy, projectMeta: [],
    payment: { number: m.receiptNumber, date: last.at ? fmtDate(last.at) : '', method: last.method, reference: last.reference },
    amount: last.cents / 100, contractTotal: m.totalCents / 100, totalLabel: 'Job total',
    credits: m.credits.map((c) => ({ label: c.label, amountAbs: c.cents / 100 }))
      .concat(shown.map((p) => ({ label: p.method + (p.at ? ', ' + fmtDate(p.at) : ''), amountAbs: p.cents / 100 }))),
    priorPayments: (before.length - shown.length ? before.reduce((s, p) => s + p.cents, 0) : 0) / 100,
    overpaid: Math.max(0, m.paidCents + m.credits.reduce((s, c) => s + c.cents, 0) - m.totalCents) / 100,
    balanceLabel: 'Balance remaining', balanceRemaining: 0,
    appliedTo: m.invoiceNumbers.length ? (m.invoiceNumbers.length > 1 ? 'Invoices ' : 'Invoice ') + m.invoiceNumbers.join(', ') : null,
    photoPlate: null, issued: fmtDate(nowMs),
  };
}

const TIERS = ['economy', 'standard', 'preferred', 'elite', 'beyond', 'workmanship'];
const NBD_WORDS = /\bNBD\b|No Big Deal|Joe Deal|nobigdealwithjoedeal/i;
const DAMAGE = /\b(damage\w*|hail|wind|storm|claims?|insur\w*|adjuster|deductible)\b/i;
/** The warranty.hbs payload, or null. Only these fields are copied. */
function warranty(w, who, certNumber, nowMs, HttpsError) {
  if (!w || typeof w !== 'object') return null;
  const bad = (m) => { throw new HttpsError('failed-precondition', m); };
  const day = /^\d{4}-\d{2}-\d{2}$/.test(String(w.installDate || '')) ? ms(w.installDate) : 0;
  if (!day) bad('Add the install date, because the warranty starts on it.');
  if (day > nowMs + 864e5) bad('The install date is in the future. Fix it first.');
  const work = text(w.work, 120);
  if (!work) bad('Say what work was done, like “Roof replacement”.');
  if (DAMAGE.test(work)) bad('Name the work that was done, not the damage or the claim.');
  if (!TIERS.includes(w.tier) || !(text(w.workmanshipLine) || text(w.manufacturerLine))) bad('This job’s warranty couldn’t be read from its estimate.');
  const dateFormatted = fmtDate(day);
  return Object.assign({}, who, {
    owner: who.preparedFor.name, address: who.preparedFor.address, dateFormatted, work, projectMeta: [],
    tier: w.tier, tierLabel: text(w.tierLabel, 160), tierLabelLong: text(w.tierLabel, 160), tierTerms: text(w.tierTerms, 1200), certNumber,
    isElite: w.isElite === true, isPreferred: w.isPreferred === true, isEconomy: w.isEconomy === true, isBeyond: w.isBeyond === true,
    pledgeLine: text(w.pledgeLine, 300), laborYears: Number(w.laborYears) || 0, workmanshipLine: text(w.workmanshipLine, 600), manufacturerLine: text(w.manufacturerLine, 600),
    manufacturer: text(w.manufacturer, 60), notRoof: w.notRoof === true, productWord: w.productWord === 'siding' ? 'siding' : 'materials',
  });
}

const { paperLine } = require('./photo-numbers-logic');
const PHASES = { before: ['Before', 'The property at the start of the project.'], during: ['During', 'The crew at work on your property.'],
  after: ['After', 'The finished work.'], other: ['Project photos', ''] };
/**
 * The photoReport.hbs payload, or null with no photo to print. Captions keep nothing about a claim.
 * shelf: the one shared set (photo-set.js), and then every photo in list carries its shared number n. null = switched off.
 */
function photos(list, lead, bucketName, shelf) {
  const ok = shelf ? () => true : photoAllowed(bucketName), claim = [lead.claimNumber, lead.claimNo].map((c) => text(c, 60).toLowerCase()).filter((c) => c.length > 3)
    .concat([lead.insCarrier, lead.insuranceCarrier, lead.insuranceCompany, lead.carrier].map((c) => text(c, 100).toLowerCase().replace(/\b(insurance|ins|company|co)\b\.?/g, '').trim()).filter((c) => c.length > 1));
  const say = (v, max) => { const t = cleanText(text(v, max)); return /\b(claims?|insur\w*|adjuster|deductible|carrier)\b/i.test(t) || claim.some((c) => t.toLowerCase().includes(c)) ? '' : t; };
  const by = { before: [], during: [], after: [], other: [] };
  (Array.isArray(list) ? list : []).filter((p) => p && ok(String(p.url || ''))).slice(0, shelf ? MAX_SHARED : MAX_PHOTOS).forEach((p) => {
    (by[p.phase] || by.other).push({ url: String(p.url), caption: say(p.caption, shelf ? 2000 : 160), location: say(p.location, 40), dateLabel: text(p.date, 30), scaleNote: '', ...(shelf ? { n: p.n } : {}) });
  });
  if (shelf) Object.values(by).forEach((a) => a.sort((x, y) => x.n - y.n));
  const sections = Object.keys(by).filter((k) => by[k].length).map((k) => ({ id: k, title: PHASES[k][0], blurb: PHASES[k][1], photos: by[k] }));
  if (!sections.length) return null;
  const count = sections.reduce((n, s) => n + s.photos.length, 0);
  const nums = shelf ? [].concat(...sections.map((s) => s.photos.map((p) => p.n))) : [];
  return { count, ...(shelf ? { nums, sharedSet: paperLine(nums, shelf.all) } : {}), mode: 'homeowner', summary: { headline: shelf ? 'Selected project photos' : 'Your project in pictures', body: '' }, sections, pairs: [], toc: [], meta: [], notes: {},
    opts: { cover: 'none', density: 'comfortable', columns: 0, fit: 'cover', numbering: shelf ? 'continuous' : 'none', ...(shelf ? { numberLabel: 'Photo' } : {}), showToc: false, showStats: false, showPairs: false, showDate: true, showLocation: true, showDamage: false, showSeverity: false, signature: 'none' } };
}

/** ctx: { db, uid, token, companyId, company, bucketName, mayOpen, HttpsError, nowMs }. ask: data.packet. */
async function prepare(ask, ctx) {
  const { db, uid, token, companyId, company, HttpsError } = ctx, nowMs = ctx.nowMs || Date.now();
  const leadId = String(ask.leadId || '');
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(leadId)) throw new HttpsError('invalid-argument', 'leadId required');
  const leadRef = db.doc(`leads/${leadId}`), snap = await leadRef.get();
  const lead = snap.exists ? (snap.data() || {}) : null;
  if (!lead || lead.deleted === true) throw new HttpsError('not-found', 'Customer not found');
  // The paper carries the caller's company, so the customer must be that company's too.
  if (!(await ctx.mayOpen(db, token, uid, lead)) || (lead.companyId && lead.companyId !== companyId)) throw new HttpsError('permission-denied', 'Not your customer');
  if (!company.footerName) throw new HttpsError('failed-precondition', 'Add your company name in Settings first. It prints on every page of the packet.');

  const rows = (s) => s.docs.map((x) => Object.assign({}, x.data(), { id: x.id }));
  const [invoices, estimates, jobs] = await Promise.all([
    PIF.loadLeadInvoices(db, leadId, lead, null),
    db.collection('estimates').where('leadId', '==', leadId).get().then(rows),
    leadRef.collection('jobs').get().then(rows),
  ]);
  const own = estimates.filter((e) => PIF.invoiceInLeadTenant(e, lead));
  const m = money({ lead, leadId, jobs, estimates: own, invoices, jobId: ask.jobId ? String(ask.jobId) : '' });
  if (m.refuse) throw new HttpsError('failed-precondition', m.refuse);
  const last = m.payments[m.payments.length - 1];
  const facts = { jobId: m.jobId, estimateId: m.estimateId, total: dollars(m.totalCents), payments: m.payments.map((p) => ({ amount: dollars(p.cents), method: p.method, date: p.at ? fmtDate(p.at) : '' })), warnings: m.warnings, maxPhotos: ctx.sharedOn && await ctx.sharedOn(lead) ? MAX_SHARED : MAX_PHOTOS };
  if (ask.check === true) return { facts };

  const prefix = /^[A-Z0-9]{2,6}$/.test(String(ask.prefix || '')) ? ask.prefix : 'CUS';
  const mint = (kind) => `${prefix}-${kind}-` + String(parseInt(crypto.createHash('sha256').update([companyId, leadId, m.jobId, kind].join('|')).digest('hex').slice(0, 8), 16) % 100000).padStart(5, '0');
  const rep = text(ask.repName, 60);
  const who = {
    preparedFor: { name: text([lead.firstName, lead.lastName].filter(Boolean).join(' ') || lead.name, 100) || 'Homeowner', address: text(lead.address, 200), customerId: lead.customerId || null, projectLine: null },
    preparedBy: company.isNbd ? PREPARED_BY : { name: rep || company.footerName, role: rep ? company.footerName : 'Your contractor', phone: company.phone || '', email: company.email || '' },
  };
  const filed = lead.warranty && ask.warranty && ask.warranty.certNumber && ask.warranty.certNumber === lead.warranty.certNumber ? text(lead.warranty.certNumber, 40) : '';
  const parts = [{ key: 'receipt', payload: receipt(m, who, nowMs) }];
  const w = warranty(ask.warranty, who, filed || mint('WC'), nowMs, HttpsError);
  // The wording comes from the page, so the server checks that NBD's own terms print only for NBD.
  if (w && !company.isNbd && (NBD_WORDS.test([w.tierLabel, w.tierTerms, w.pledgeLine, w.workmanshipLine, w.manufacturerLine].join(' ')) || w.pledgeLine || w.laborYears || w.isPreferred || w.isElite)) {
    throw new HttpsError('failed-precondition', 'The warranty wording does not belong to your company. Reload the page and try again.');
  }
  if (w) w.unfiled = !filed; // "Recorded on file" only when it is
  if (w) parts.push({ key: 'warranty', payload: w });
  // Only photos in this job's shared set go on a paper that leaves here, each with its shared number and its own caption.
  const shelf = ctx.shelf ? await ctx.shelf(leadId, lead, m.jobId) : null;
  const held = (p) => { const h = ctx.held(p, shelf); return h && Object.assign(h, { caption: shelf.find(p).caption || h.caption }); };
  const ph = photos(shelf ? (Array.isArray(ask.photos) ? ask.photos : []).map(held).filter(Boolean) : ask.photos, lead, ctx.bucketName, shelf);
  if (ph) parts.push({ key: 'photoReport', payload: ph });
  const inside = ['your receipt', w && 'your warranty certificate', ph && 'photos of the job'].filter(Boolean);
  const number = mint('PKT');
  const after = ph && ph.sections.find((x) => x.id === 'after');
  const cover = {
    docNumber: number, coverPhoto: after ? after.photos[0].url : null, coverTagline: 'Paid in full.<br>Thank you.', ...who,
    coverSub: `Inside: ${inside.length > 1 ? inside.slice(0, -1).join(', ') + ' and ' + inside[inside.length - 1] : inside[0]}. Keep this with your home records.`,
    projectMeta: [{ label: 'Job total', value: dollars(m.totalCents) }].concat(last.at ? [{ label: 'Paid in full', value: fmtDate(last.at) }] : [], [{ label: 'Packet No.', value: number }]),
  };
  return { facts, number, cover, parts, ...(shelf && ph ? { photoSet: { leadId, shelf, nums: ph.nums } } : {}) };
}

// Each part keeps its own letterhead and starts on a fresh page; its own cover is
// left out, and the closing seal prints once, at the end. Styles only.
const CSS = {
  part: '.cover-v2{display:none!important}main>:first-child,.cover-v2+*{break-before:auto!important;page-break-before:auto!important}',
  tight: '.sig-block,.affiliates,.doc-band-bottom{margin-top:10pt!important;padding-top:8pt!important}.affiliates{break-inside:avoid}',
  // Photos run on from their heading and from section to section, instead of a page each.
  photoReport: '.doc-band-top{display:none!important}main>section{break-before:auto!important;page-break-before:auto!important}main>section+section{margin-top:18pt}',
  notLast: '.doc-band-bottom{display:none!important}',
};

// The receipt and the certificate each fit one page: printed a little smaller only
// as far as needed. One that still runs over at the smallest size prints at the first.
const SIZES = [0.9, 0.82, 0.74];

/** → Buffer. deps: { doc(templateKey, payload, css) → Buffer, pdfLib }. */
async function build(p, deps) {
  const pagesOf = async (bytes) => (await deps.pdfLib.PDFDocument.load(bytes)).getPageCount();
  const one = async (x, i) => {
    const css = (i ? CSS.part : '') + (i < p.parts.length ? CSS.notLast : '');
    if (x.key === 'packet' || x.key === 'photoReport') return deps.doc(x.key, x.payload, css + (CSS[x.key] || ''));
    let first = null;
    for (const z of SIZES) {
      const bytes = await deps.doc(x.key, x.payload, css + CSS.tight + `main{zoom:${z}}`);
      if (await pagesOf(bytes) === 1) return bytes;
      first = first || bytes;
    }
    return first;
  };
  // One after another: with several pages open at once Chromium now and then never
  // reports one of them as loaded, and the whole print times out (seen in 5 of 9 runs).
  const files = [];
  for (const [i, x] of [{ key: 'packet', payload: p.cover }].concat(p.parts).entries()) files.push(await one(x, i));
  return join(files.map((bytes) => ({ bytes })), deps.pdfLib);
}

module.exports = { prepare, build, money, paymentsOf, receipt, warranty, photos, MAX_PHOTOS, CSS };

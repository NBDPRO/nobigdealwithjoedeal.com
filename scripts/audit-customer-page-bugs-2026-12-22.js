/**
 * scripts/audit-customer-page-bugs-2026-12-22.js: READ ONLY. Writes nothing,
 * calls nothing but Firestore and Storage reads (no Stripe).
 *
 * Did any real customer meet one of the four bugs fixed on 2026-12-22?
 *   1. an invoice closed another way whose online pay link was never used, and
 *      invoices that took in more than their total;
 *   2. a customer who signed two contracts for one estimate, or has two open;
 *   3. a contract signed by link whose contractor box was filled in there too;
 *   4. a Quick Quote sent with payment terms for another price.
 *
 * Prints counts and record ids. Names only with --names (never paste those
 * into the repo or the shared Drive).
 *
 * RUN (application-default credentials with Firestore + Storage read)
 *   node scripts/audit-customer-page-bugs-2026-12-22.js --company=<id> [--names]
 * In Cloud Shell, with no packages: scripts/_admin-rest-readonly.js saved as _admin.js.
 */
'use strict';

const cents = (v) => Math.round((Number(v) || 0) * 100);
const ms = (t) => (t && typeof t.toMillis === 'function' ? t.toMillis() : Number(t) || 0);

/** 1. → 'overpaid' | 'link_left_open' | '' */
function payLinkFinding(inv) {
  const i = inv || {};
  const total = cents(i.total);
  if (total > 0 && cents(i.amountPaid) > total) return 'overpaid';
  const closed = i.deleted === true || /^(paid|void|voided|cancelled)$/i.test(String(i.status || ''));
  if (!closed || !/^plink_/.test(String(i.stripeInvoiceId || '')) || i.payLinkClosedId === i.stripeInvoiceId) return '';
  // The link is single use: an online payment made after it was sent spent it.
  const last = (Array.isArray(i.payments) ? i.payments : []).filter((p) => p && Number(p.amount) > 0).pop();
  return last && last.method === 'stripe' ? '' : 'link_left_open';
}

/** 2. offers = [{ estimateId, state: 'signed'|'open', offerMs, signedMs, ref }] of one customer → findings */
function twoContracts(offers) {
  const by = {};
  offers.forEach((o) => { if (o.estimateId) (by[o.estimateId] = by[o.estimateId] || []).push(o); });
  const out = [];
  Object.keys(by).forEach((estimateId) => {
    const signed = by[estimateId].filter((o) => o.state === 'signed').sort((a, b) => a.signedMs - b.signedMs);
    const open = by[estimateId].filter((o) => o.state === 'open');
    const last = signed[signed.length - 1];
    if (last && signed.some((o) => o !== last && o.offerMs > last.offerMs)) out.push({ estimateId, kind: 'older_signed_last' });
    else if (signed.length > 1) out.push({ estimateId, kind: 'signed_twice' });
    if (signed.length && open.length) out.push({ estimateId, kind: 'signed_and_still_open' });
    else if (open.length > 1) out.push({ estimateId, kind: 'two_open' });
  });
  return out;
}

/** 3. The company's box in the signed record is finalized while it was not in the original. */
function contractorBoxFilled(originalHtml, signedHtml) {
  const done = (html) => (String(html || '').match(/<div\b[^>]*\bdata-nbd-sig\s*=\s*["'](?:rep|contractor|inspector)["'][^>]*>/gi) || [])
    .some((tag) => /data-nbd-sig-finalized\s*=\s*["']1["']/i.test(tag));
  return done(signedHtml) && !done(originalHtml);
}

/** 4. The saved terms are the standard wording with figures for another total.
 *  state: over $25,000 the standard wording needs one that isn't Ohio's (quick-quote-logic.js, 2026-12-30). */
function quoteTermsWrong(est, QQ) {
  const qq = (est && est.quickQuote) || {};
  const text = String(qq.termsText || '').trim();
  const def = QQ.defaultTerms({ totalCents: qq.baseTotalCents, kyInsurance: qq.kyInsurance === true, hasOption: (qq.options || []).length > 0, state: 'KY' }).text;
  if (!text || text === def) return false;
  const shape = (s) => s.replace(/\$[\d,]+\.\d{2}/g, '$');
  return [{ totalCents: 100 }, { totalCents: 1e7, state: 'KY' }, { totalCents: 1e7, hasOption: true, state: 'KY' }].some((o) => shape(QQ.defaultTerms(o).text) === shape(text));
}

module.exports = { payLinkFinding, twoContracts, contractorBoxFilled, quoteTermsWrong };

if (require.main === module) {
  const { initAdmin, getFirestore, getStorage } = require('./_admin');
  const QQ = require('../functions/quick-quote-logic');
  const PROJECT = process.env.NBD_PROJECT || 'nobigdeal-pro';
  const args = process.argv.slice(2);
  const COMPANY = (args.find((a) => a.startsWith('--company=')) || '').split('=')[1] || '';
  const NAMES = args.includes('--names');
  if (!COMPANY) { console.error('--company=<id> required'); process.exit(2); }

  (async () => {
    initAdmin({ projectId: PROJECT, storageBucket: process.env.NBD_BUCKET || PROJECT + '.firebasestorage.app' });
    const db = getFirestore();
    const bucket = getStorage().bucket();
    const leads = new Map();
    const own = async (col) => {   // companyId, plus older rows that only carry the owner's uid
      const m = new Map();
      for (const f of ['companyId', 'userId', 'ownerUid']) (await db.collection(col).where(f, '==', COMPANY).get()).forEach((d) => m.set(d.id, d));
      return [...m.values()];
    };
    (await own('leads')).forEach((d) => leads.set(d.id, d.data()));
    const who = (id) => { const l = leads.get(id) || {}; return (id || '-') + (NAMES ? ' ' + [l.firstName, l.lastName].filter(Boolean).join(' ') : ''); };
    const show = (title, rows) => { console.log('\n' + title + ': ' + rows.length); rows.forEach((r) => console.log('  ' + r)); };

    const inv = (await own('invoices')).map((d) => ({ id: d.id, x: d.data() }));
    const pick = (k) => inv.filter((i) => payLinkFinding(i.x) === k);
    show('1a. Invoices that took in more than their total', pick('overpaid').map((i) => i.id + '  customer ' + who(i.x.leadId)));
    show('1b. Closed invoices whose pay link may still be open (check these link ids in Stripe)', pick('link_left_open').map((i) => i.id + '  ' + i.x.stripeInvoiceId + '  customer ' + who(i.x.leadId)));

    const offers = new Map();
    const add = (leadId, o) => { if (!offers.has(leadId)) offers.set(leadId, []); offers.get(leadId).push(o); };
    (await own('esign_envelopes')).forEach((d) => {
      const e = d.data();
      if (e.kind !== 'estimate') return;
      const state = e.status === 'completed' ? 'signed' : e.status === 'sent' || e.status === 'viewed' ? 'open' : '';
      if (state) add(e.leadId, { estimateId: e.estimateId, state, offerMs: ms(e.sentAtMs) || ms(e.createdAt), signedMs: ms(e.signedAt) });
    });
    const links = (await own('doc_sign_tokens')).map((d) => d.data());
    links.forEach((t) => {
      const ps = t.priceSnapshot;
      const live = t.status === 'pending' && ms(t.expiresAt) > Date.now();
      if (ps && ps.estimateId && (live || t.status === 'signed')) add(t.leadId, { estimateId: ps.estimateId, state: live ? 'open' : 'signed', offerMs: ms(ps.mintedAtMs) || ms(t.mintedAt), signedMs: ms(t.signedAt) });
    });
    const two = [];
    offers.forEach((list, leadId) => twoContracts(list).forEach((f) => two.push(f.kind + '  customer ' + who(leadId) + '  estimate ' + f.estimateId)));
    show('2. Customers with two contracts for one estimate', two);

    const filled = [];
    const unread = [];
    const label = (t) => t.docTypeName + '  customer ' + who(t.leadId) + '  document ' + t.docId;
    for (const t of links.filter((l) => l.status === 'signed')) {
      const s = await db.doc('leads/' + t.leadId + '/documents/' + t.docId).get();
      const d = s.exists ? s.data() : null;
      if (!d) { unread.push(label(t) + '  (record gone)'); continue; }
      const read = async (p) => (p ? (await bucket.file(p).download())[0].toString('utf8') : '');
      try {
        if (contractorBoxFilled(await read(d.originalHtmlPath), await read(t.htmlPath))) filled.push(label(t));
      } catch (_) { unread.push(label(t) + '  (file not readable)'); }
    }
    show('3. Documents whose contractor box was filled in from the customer\'s link', filled);
    if (unread.length) show('   Signed documents that could not be read', unread);

    const quotes = (await own('estimates')).filter((d) => d.data().type === 'quick_quote' && quoteTermsWrong(d.data(), QQ));
    show('4. Quick Quotes whose payment terms are for another price', quotes.map((d) => d.id + '  ' + (d.data().sentAt ? 'SENT' : 'not sent') + '  customer ' + who(d.data().leadId)));
  })().catch((e) => { console.error(e); process.exit(1); });
}

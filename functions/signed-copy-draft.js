/**
 * functions/signed-copy-draft.js: the signed copy, as a DRAFT email for the rep
 * to send (2026-12-22). NOTHING here sends (Joe, 2026-12-12: nothing goes to a
 * customer on its own).
 *
 * With the switch on, a completed signature puts one draft per signer in the
 * customer's "Docs to review" queue (leads/{id}/doc_drafts/signedcopy_*). It
 * goes out only from the rep's own Send (doc-draft-send.js), where the kill
 * switch, do-not-contact and the address check run again. The email carries a
 * link to the customer's project page, where the signed copy is; Send shares a
 * generated document on that page first (shareDocId), so the link never leads
 * to a page without it.
 *
 * Off unless messaging_controls/automations.signedCopyEmail === true and the
 * customer and email switches are open (MessagingControls.automationStatus), and,
 * for a company other than NBD, companyProfile/{companyId}.signedCopyDrafts ===
 * true. Off = no draft, no bell text, no read beyond the switch.
 *
 * Once per signed document and address: the draft's id is made from both and it
 * is create-only, so a retry leaves the first draft (edited, sent or dismissed)
 * as it is. A signed copy that was already emailed to a signer (e-sign envelopes
 * do this themselves) gets no draft; the caller leaves that signer out.
 */
'use strict';

const crypto = require('crypto');
const D = require('./doc-drafts-logic');
const ESL = require('./esign-logic');
const SendGuard = require('./email-send-guard');
const { logger } = require('firebase-functions/v2');

const AUTOMATION_KEY = 'signedCopyEmail';
const COMPANY_FIELD = 'signedCopyDrafts';
const LINK_MIN_LIFE_MS = 7 * 86_400_000;
const LINK_DAYS = 30;

const seg = (s, n) => String(s == null ? '' : s).replace(/[^A-Za-z0-9_-]/g, '').slice(0, n);
const norm = (e) => String(e == null ? '' : e).trim().toLowerCase();

/** One draft per signed document (sourceId) and address. */
function draftId(sourceId, email) {
  return 'signedcopy_' + seg(sourceId, 80) + '_' + crypto.createHash('sha256').update(norm(email)).digest('hex').slice(0, 12);
}

/** Pure. { subject, body }: what the customer reads. Anything the company has not filled in is a [[blank]], which blocks Send. */
function build(o) {
  const title = ESL.cleanLabel(o.title, 80) || 'your document';
  const first = D.firstNameOf({ name: o.name });
  const phone = o.brand.phone || D.PH.phone;
  return {
    subject: 'Your signed copy: ' + title,
    body: (first ? 'Hi ' + first + ',' : 'Hi,') + '\n\n'
      + 'Thank you for signing. Your signed copy (' + title + ') is on your project page, under Your Documents:\n'
      + o.url + '\n\n'
      + 'Please save or print it for your records, because the link stops working after a while. If you need it again, call ' + phone + '.\n\n'
      + (o.brand.name || D.PH.company) + '\n' + phone,
  };
}

/** What the "Document signed" bell adds. '' when there is nothing to say. */
function bellText(r) {
  if (!r || !r.on) return '';
  const n = r.drafted;
  let t = '';
  if (n) t += ' ' + (n === 1 ? 'A signed copy email is' : n + ' signed copy emails are') + ' waiting in Docs to review. Nothing was sent.';
  if (r.noEmail) t += ' No signed copy email was drafted for ' + (r.noEmail === 1 ? 'one signer' : r.noEmail + ' signers') + ': no email for them on this customer.';
  return t;
}

/**
 * o = { leadId, sourceId, title, signers: [{ name, email, isCustomer? }], docId? }
 *   isCustomer: use the customer's own address on file.
 *   docId: the leads/{id}/documents row of a generated document; '' for an
 *   envelope, whose signed PDF is on the project page by itself.
 * deps (tests): { FieldValue, MessagingControls }
 * → { on: false } | { on: true, drafted, noEmail, reason? }. Never throws.
 */
async function draftSignedCopy(db, o, deps) {
  const off = { on: false };
  let out = off;
  try {
    const MC = (deps && deps.MessagingControls) || require('./messaging-controls');
    const st = await MC.automationStatus(db, AUTOMATION_KEY, 'email', true);
    if (!st.enabled) return off;
    if (!o || !/^[A-Za-z0-9_-]{1,128}$/.test(String(o.leadId || ''))) return off;
    const leadRef = db.doc('leads/' + o.leadId);
    const ls = await leadRef.get();
    const lead = ls.exists ? (ls.data() || {}) : null;
    if (!lead || lead.deleted === true || lead.archived === true) return off;
    const tenant = String(lead.companyId || lead.userId || '');
    const ps = tenant ? await db.doc('companyProfile/' + tenant).get() : null;
    const profile = ps && ps.exists ? (ps.data() || {}) : {};
    if (!require('./zelle-contact').isNbdCompany(tenant) && profile[COMPANY_FIELD] !== true) return off;

    out = { on: true, drafted: 0, noEmail: 0 };
    if (SendGuard.leadIsDoNotContact(lead)) { out.reason = 'do_not_contact'; return out; }
    if (o.docId) {
      const row = await db.doc('leads/' + o.leadId + '/documents/' + o.docId).get();
      const meta = row.exists ? (row.data() || {}) : null;
      // A kind of document the project page never shows has no link to give.
      if (!meta || meta.deleted === true || !require('./portal-doc-policy').isShareableKind(meta)) { out.reason = 'not_shown_on_page'; return out; }
    }

    const to = new Map();
    for (const s of Array.isArray(o.signers) ? o.signers : []) {
      const email = String((s && (s.isCustomer ? lead.email : s.email)) || '').trim();
      if (!ESL.EMAIL_RE.test(email) || !(SendGuard.recipientOnRecord(email, lead, null) || ESL.recipientOnRecord(lead, email))) { out.noEmail++; continue; }
      if (!to.has(norm(email))) to.set(norm(email), { email, name: (s && s.name) || '' });
    }
    const fresh = [];
    for (const s of to.values()) {
      const ref = db.doc('leads/' + o.leadId + '/doc_drafts/' + draftId(o.sourceId, s.email));
      if (!(await ref.get()).exists) fresh.push({ ref, s });
    }
    if (!fresh.length) return out;

    const FieldValue = (deps && deps.FieldValue) || require('firebase-admin/firestore').FieldValue;
    const url = (await require('./after-signing').livePortalUrl(db, o.leadId, lead, LINK_MIN_LIFE_MS))
      || 'https://nobigdealwithjoedeal.com/pro/portal.html?token='
        + (await require('./portal-token-mint').writePortalToken(db, o.leadId, lead, 'system:signed-copy', LINK_DAYS)).token;
    const brand = D.brandOf(profile, tenant);
    const spec = D.sendableKind(D.SIGNED_COPY_KIND);
    for (const { ref, s } of fresh) {
      const text = build({ title: o.title, name: s.name, url, brand });
      try {
        await ref.create({
          status: 'draft', kind: D.SIGNED_COPY_KIND, label: spec.label, emailKind: spec.emailKind,
          event: 'signed_copy', channel: 'email', to: s.email, subject: text.subject, body: text.body,
          leadId: o.leadId, jobId: typeof lead.activeJobId === 'string' ? lead.activeJobId.slice(0, 40) : '',
          companyId: lead.companyId || null, userId: lead.userId || null,
          customerName: String(s.name || lead.name || '').replace(/\s+/g, ' ').trim().slice(0, 100),
          sourceId: String(o.sourceId).slice(0, 120), scheduleBasis: '',
          ...(o.docId ? { shareDocId: String(o.docId) } : {}),
          createdAt: FieldValue.serverTimestamp(), createdBy: 'system: signed copy',
        });
        out.drafted++;
      } catch (e) {
        if (!(e && (e.code === 6 || /already.exists/i.test(String(e.message || ''))))) throw e;
      }
    }
    logger.info('signed_copy_drafted', { leadId: o.leadId, sourceId: o.sourceId, drafted: out.drafted, noEmail: out.noEmail });
    return out;
  } catch (e) {
    logger.error('signed_copy_draft_failed', { leadId: o && o.leadId, sourceId: o && o.sourceId, err: e && e.message });
    return out.on ? Object.assign({}, out, { reason: 'error' }) : off;
  }
}

module.exports = { AUTOMATION_KEY, COMPANY_FIELD, draftId, build, bellText, draftSignedCopy };

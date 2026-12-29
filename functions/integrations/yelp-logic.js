/**
 * functions/integrations/yelp-logic.js — pure rules for yelp.js.
 *
 * The body is the flat set of fields the Zap is set up to send (the names are
 * OURS, listed in documentation/runbooks/YELP-LEADS-SETUP.md), so there is no
 * Yelp schema to guess at. Every value is customer text: bounded, never run.
 */
'use strict';

const { phoneDigits10 } = require('../phone-utils');

const text = (v, max) => (v == null || typeof v === 'object' ? '' : String(v).replace(/\u0000/g, '').trim().slice(0, max));

/** Only a link into Yelp itself is kept for the alert. */
function yelpLink(v) {
  try {
    const u = new URL(text(v, 500));
    return u.protocol === 'https:' && !u.username && !u.port && /(^|\.)yelp\.com$/.test(u.hostname) ? u.href : '';
  } catch (_) { return ''; }
}

function leadNotes(l) {
  const parts = [];
  if (l.service) parts.push('Yelp: ' + l.service);
  if (l.details) parts.push(l.details);
  if (!l.phone) parts.push('No phone yet: Yelp shows one only if the customer shares it. Reply in Yelp.');
  // Yelp's address is a relay that belongs to the Yelp conversation, so it is never saved as the customer's email.
  parts.push('No email: Yelp hides it. Ask on first contact.');
  if (l.link) parts.push(l.link);
  return parts.join('\n');
}

/** body -> { leadId, isTest, doc } or { error }. */
function normalizeLead(body) {
  const b = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  if (text(b.test, 10).toLowerCase() === 'true') return { isTest: true };
  const leadId = text(b.lead_id, 200);
  if (!leadId) return { error: 'lead_id is missing' };
  const name = text(b.name, 120);
  const phone = text(b.phone, 40);
  if (!name && !phone) return { error: 'name and phone are both missing' };
  const parts = name.split(/\s+/).filter(Boolean);
  const l = {
    firstName: parts[0] || '(Yelp lead)', lastName: parts.slice(1).join(' '),
    phone, phoneDigits: phoneDigits10(phone),
    address: [text(b.city, 80), [text(b.state, 20), text(b.zip, 12)].filter(Boolean).join(' ')].filter(Boolean).join(', '),
    service: text(b.service, 200), details: text(b.details, 4000), link: yelpLink(b.link),
  };
  return { leadId, isTest: false, doc: Object.assign(l, { yelpLeadId: leadId, notes: leadNotes(l) }) };
}

module.exports = { normalizeLead, leadNotes, yelpLink };

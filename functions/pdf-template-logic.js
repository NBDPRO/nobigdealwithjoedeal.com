/**
 * functions/pdf-template-logic.js — the pure half of uploaded PDF templates
 * (2026-12-18). A company uploads its own contract PDF once, marks where the
 * customer's details go and where the customer signs, and then makes a filled
 * copy for any customer. No Firebase, no I/O: tested by
 * tests/pdf-templates-2026-12-18.test.js.
 *
 * A template field is an e-sign field (esign-stamp.js FIELD_TYPES, PDF points)
 * plus, for a `text` field, an optional `fill`: the value the SERVER writes
 * into the copy from the customer record or the template's own settings. Those
 * are burned in when the copy is made. Every other field is left for the
 * customer to complete when they sign.
 */
'use strict';

/** What a `text` field can be filled with, and the label the placement page shows. */
const FILLS = {
  customer_name: 'Customer name',
  property_address: 'Property address',
  today: "Today's date",
  company_name: 'Company legal name',
  contractor_signatory: 'Contractor signature line',
};

/** Only one built-in may be stood in for today: the Roofing Contract. */
const REPLACEABLE = ['contract'];

const ID_RE = /^[A-Za-z0-9_-]{6,64}$/;

function isOwnTemplatePath(p, uid, templateId) {
  if (typeof p !== 'string' || p.length > 400 || p.includes('..')) return false;
  return p === `doc-templates/${uid}/${templateId}/template.pdf`;
}

/** The contractor signature line as typed, trimmed; '' when unusable. */
function cleanSignatory(v) {
  if (typeof v !== 'string') return '';
  const s = v.replace(/\s+/g, ' ').trim();
  return s.length > 120 ? '' : s;
}

function customerName(lead) {
  const l = lead || {};
  return (((l.firstName || '') + ' ' + (l.lastName || '')).trim() || l.name || '').trim();
}

function propertyAddress(lead) {
  const l = lead || {};
  const street = String(l.address || '').trim();
  const tail = [l.city, [l.state, l.zip].filter(Boolean).join(' ')].filter((x) => x && String(x).trim()).join(', ');
  if (!tail) return street;
  // An address already typed with its city (one-line entry) is not repeated.
  if (l.city && street.toLowerCase().includes(String(l.city).toLowerCase())) return street;
  return street ? street + ', ' + tail : tail;
}

function formatToday(nowMs, timeZone) {
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: timeZone || 'America/New_York', year: 'numeric', month: 'long', day: 'numeric' }).format(new Date(nowMs));
  } catch (_) {
    return new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: 'long', day: 'numeric' }).format(new Date(nowMs));
  }
}

/**
 * Clean a saved layout: keep the e-sign shape, keep `fill` only on text
 * fields and only from FILLS. Throws on anything else so a bad save is loud.
 */
function sanitizeTemplateFields(fields) {
  if (!Array.isArray(fields)) throw new Error('fields must be a list');
  return fields.map((f) => {
    const out = {
      id: f.id, type: f.type, page: f.page, x: f.x, y: f.y, w: f.w, h: f.h,
      required: f.required !== false,
      label: typeof f.label === 'string' ? f.label.slice(0, 200) : '',
      role: typeof f.role === 'string' ? f.role.slice(0, 64) : 'signer',
    };
    if (f.fill != null && f.fill !== '') {
      if (f.type !== 'text') throw new Error('Only a text box can be filled in from the customer record');
      if (!Object.prototype.hasOwnProperty.call(FILLS, f.fill)) throw new Error('Unknown fill: ' + String(f.fill).slice(0, 40));
      out.fill = f.fill;
      out.required = false;
    }
    return out;
  });
}

/**
 * Split a template into what the server writes now (filled) and what the
 * signer completes later (signer), with the value for every filled field.
 * Returns { values, signerFields, missing } — missing names each fill that
 * has no value, so the caller can refuse rather than ship a blank.
 */
function planFill(template, lead, opts) {
  const o = opts || {};
  const fields = Array.isArray(template && template.fields) ? template.fields : [];
  const source = {
    customer_name: customerName(lead),
    property_address: propertyAddress(lead),
    today: formatToday(o.nowMs || Date.now(), o.timeZone),
    company_name: String(o.companyName || '').trim(),
    contractor_signatory: cleanSignatory(template && template.signatory),
  };
  const values = {};
  const filled = [];
  const signerFields = [];
  const missing = [];
  for (const f of fields) {
    if (f.fill) {
      const v = source[f.fill] || '';
      if (!v) { if (!missing.includes(f.fill)) missing.push(f.fill); continue; }
      values[f.id] = { text: v };
      filled.push(f);
    } else {
      const g = Object.assign({}, f);
      delete g.fill;
      signerFields.push(g);
    }
  }
  return { values, filled, signerFields, missing };
}

/** Plain words for a refused fill. */
function describeMissing(missing) {
  return 'Fill in ' + missing.map((m) => (FILLS[m] || m).toLowerCase()).join(', ') + ' before making a copy.';
}

module.exports = {
  FILLS, REPLACEABLE, ID_RE, isOwnTemplatePath, cleanSignatory,
  customerName, propertyAddress, formatToday, sanitizeTemplateFields, planFill, describeMissing,
};

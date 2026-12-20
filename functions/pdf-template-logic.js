/**
 * functions/pdf-template-logic.js — the pure half of uploaded PDF templates
 * (2026-12-18). A company uploads its own contract PDF once, marks where the
 * customer's details go and where the customer signs, and then makes a filled
 * copy for any customer. No Firebase, no I/O: tested by
 * tests/pdf-templates-2026-12-18.test.js.
 *
 * A template field is an e-sign field (esign-stamp.js FIELD_TYPES, PDF points)
 * plus, for a `text` field, an optional `fill`: the value the SERVER writes
 * into the copy. Those are burned in when the copy is made. Every other field
 * is left for the customer to complete when they sign.
 *
 * Where a value comes from (2026-12-18 review):
 *   - typed by the rep when they make the copy (ENTRY_FILLS): the homeowner's
 *     name, the signer's name and role, the price, down payment, balance and
 *     the supplements paragraph. The homeowner is NEVER taken from the CRM
 *     record's name: the record can be in a property manager's name.
 *   - the customer record, unless the rep types over it: the property address.
 *   - the company / template: today's date, company legal name, signature line.
 */
'use strict';

/** What a `text` field can be filled with, and the label the placement page shows. */
const FILLS = {
  homeowner_name: 'Homeowner name',
  property_address: 'Property address',
  signer_name: 'Signer name',
  signer_role: 'Signer role',
  contract_price: 'Contract price',
  down_payment: 'Down payment',
  balance_due: 'Balance due',
  supplements: 'Supplements paragraph',
  today: "Today's date",
  company_name: 'Company legal name',
  contractor_signatory: 'Contractor signature line',
};

/** Fill -> the key the rep types it under when making a copy. */
const ENTRY_FILLS = {
  homeowner_name: 'homeownerName', property_address: 'propertyAddress',
  signer_name: 'signerName', signer_role: 'signerRole',
  contract_price: 'contractPrice', down_payment: 'downPayment', balance_due: 'balanceDue',
  supplements: 'supplements',
};

/** Fills drawn as a wrapped paragraph rather than one shrink-to-fit line. */
const PARAGRAPH_FILLS = ['supplements'];

const MAX_CENTS = 1000000000; // $10,000,000.00

/** "$7,996.74" / "7996.74" / "7,996" -> integer cents; null when blank, NaN when not money. */
function parseDollars(v) {
  if (v == null) return null;
  const t = String(v).replace(/[\s$,]/g, '');
  if (!t) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return NaN;
  const [whole, frac = ''] = t.split('.');
  const cents = Number(whole) * 100 + Number((frac + '00').slice(0, 2));
  return cents > MAX_CENTS ? NaN : cents;
}

function formatCents(c) {
  const whole = Math.floor(c / 100).toLocaleString('en-US');
  return '$' + whole + '.' + String(c % 100).padStart(2, '0');
}

/** One line of typed text, trimmed and capped. */
function cleanLine(v, max) {
  if (typeof v !== 'string') return '';
  return v.replace(/\s+/g, ' ').trim().slice(0, max || 160);
}

/**
 * The rep's typed values, checked. Money is in cents; a blank balance is the
 * price less the down payment; a typed balance must equal that.
 * Returns { values: { fill -> text }, error } (error is plain words or '').
 */
function readEntries(entries) {
  const e = entries || {};
  const values = {};
  for (const fill of ['homeowner_name', 'property_address', 'signer_name', 'signer_role']) {
    const v = cleanLine(e[ENTRY_FILLS[fill]], fill === 'property_address' ? 240 : 160);
    if (v) values[fill] = v;
  }
  const price = parseDollars(e.contractPrice);
  const down = parseDollars(e.downPayment);
  let bal = parseDollars(e.balanceDue);
  for (const [fill, c] of [['contract_price', price], ['down_payment', down], ['balance_due', bal]]) {
    if (Number.isNaN(c)) return { values, error: FILLS[fill] + ' is not an amount of money.' };
  }
  if (price != null && down != null) {
    if (down > price) return { values, error: 'The down payment is more than the contract price.' };
    if (bal == null) bal = price - down;
    else if (bal !== price - down) return { values, error: 'The balance due is not the contract price less the down payment.' };
  }
  if (price != null) values.contract_price = formatCents(price);
  if (down != null) values.down_payment = formatCents(down);
  if (bal != null) values.balance_due = formatCents(bal);
  const sup = typeof e.supplements === 'string' ? e.supplements.replace(/\r\n?/g, '\n').trim() : '';
  if (sup.length > 3000) return { values, error: 'The supplements paragraph is too long (3,000 characters at most).' };
  if (sup) values.supplements = sup;
  return { values, error: '' };
}

/**
 * Lay a paragraph into a w x h box: the largest size from max down to 6 at
 * which every wrapped line fits. widthOf(text, size) measures a line.
 * Returns { size, lines } or null when it cannot fit even at 6pt.
 */
function layoutParagraph(text, w, h, widthOf, max) {
  const paras = String(text).split('\n');
  for (let size = max || 10; size >= 6; size -= 0.5) {
    const lines = [];
    for (const para of paras) {
      const words = para.split(/\s+/).filter(Boolean);
      if (!words.length) { lines.push(''); continue; }
      let line = '';
      for (const word of words) {
        const next = line ? line + ' ' + word : word;
        if (!line || widthOf(next, size) <= w) { line = next; continue; }
        lines.push(line); line = word;
      }
      lines.push(line);
    }
    const tooWide = lines.some((l) => widthOf(l, size) > w);
    if (!tooWide && lines.length * size * 1.2 <= h) return { size, lines };
  }
  return null;
}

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
  const typed = o.typed || {};
  const source = Object.assign({}, typed, {
    // The record's address unless the rep typed another one.
    property_address: typed.property_address || propertyAddress(lead),
    today: formatToday(o.nowMs || Date.now(), o.timeZone),
    company_name: String(o.companyName || '').trim(),
    contractor_signatory: cleanSignatory(template && template.signatory),
  });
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

/**
 * Who the copy is made out to: the typed signer, else the typed homeowner.
 * Never the CRM record's name. name is '' when neither was typed.
 */
function signerOf(values) {
  const v = values || {};
  return { name: v.signer_name || v.homeowner_name || '', role: v.signer_role || null };
}

/**
 * The credit card fee addendum (functions/card-fee-terms.js, draft PR #3546):
 * when CFT says this job gets one (NBD's own account, a fee above 0, not a
 * Kentucky insurance job), one page with the clause set's own fee paragraphs
 * and a required homeowner initials box goes after the filled pages.
 * CFT is null until card-fee-terms.js ships: then no page is added and the
 * envelope carries no cardFeeTerms stamp, so no surcharge applies (fail closed).
 * -> { bytes, addendum } (addendum null when none).
 */
async function withCardFeeAddendum(bytes, o) {
  const { CFT, DE, KyLaw, lead, profile, tenantKey, winAnsiSafe } = o || {};
  if (!CFT) return { bytes, addendum: null };
  const ctx = DE.clauseContextFor(KyLaw, lead, {});
  const feePct = CFT.addendumPct(profile, tenantKey, ctx, DE.isNbdTenant);
  let addendum = null;
  if (feePct) { addendum = await CFT.appendAddendum(bytes, feePct, ctx, winAnsiSafe); bytes = addendum.bytes; }
  return { bytes, addendum };
}

/** The fills a template uses, in FILLS order (the fill form asks only for these). */
function fillsUsed(fields) {
  const used = new Set((Array.isArray(fields) ? fields : []).map((f) => f && f.fill).filter(Boolean));
  return Object.keys(FILLS).filter((k) => used.has(k));
}

module.exports = {
  FILLS, ENTRY_FILLS, PARAGRAPH_FILLS, REPLACEABLE, ID_RE, isOwnTemplatePath, cleanSignatory,
  propertyAddress, formatToday, sanitizeTemplateFields, planFill, describeMissing,
  parseDollars, formatCents, readEntries, layoutParagraph, fillsUsed, signerOf, withCardFeeAddendum,
};

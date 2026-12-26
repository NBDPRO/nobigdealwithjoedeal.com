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
 *
 * Boxes the rep names and fills per copy (2026-12-21, J-030): any other
 * blank on the PDF (scope of work, a milestone, a price per sheet, an attic
 * note) is a CUSTOM fill box with its own name, typed when the copy is made:
 * one line, a paragraph, or an amount of money. A REP_CHECK checkbox is
 * ticked (or left empty) by the rep for that copy, such as "deposit" versus
 * "milestones". A custom box marked required must be typed; an optional one
 * left blank stays blank on the copy.
 *
 * A second signer (co-owner): customer boxes placed for "signer2" belong to
 * a second person, named in the co-owner name box when the copy is made.
 * No co-owner name typed: the co-owner's boxes are left off and one person
 * signs. Typed: the copy has two signers, one link each, in turn.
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
  cosigner_name: 'Co-owner name',
  custom_text: 'Typed box (one line)',
  custom_paragraph: 'Typed box (paragraph)',
  custom_money: 'Typed amount',
  rep_check: 'Box ticked per copy',
};

/** Boxes the rep names on the template and types a value into per copy. */
const CUSTOM_FILLS = ['custom_text', 'custom_paragraph', 'custom_money'];
/** The one fill that goes on a checkbox. */
const CHECK_FILL = 'rep_check';
/** Fills that may be left blank: the copy then shows that box empty. */
const OPTIONAL_FILLS = ['cosigner_name'];
/** The two people a template's customer boxes can belong to. */
const SIGNER_ROLES = ['signer', 'signer2'];
const SECOND_SIGNER = 'signer2';
/**
 * Fills written as money ("$1,200.00"). A box marked noSymbol prints the
 * amount without its "$", for a PDF that already prints one before the
 * blank (2026-12-22). Unmarked boxes print the "$" as before.
 */
const MONEY_FILLS = ['contract_price', 'down_payment', 'balance_due', 'custom_money'];

function withoutSymbol(text) {
  return String(text).replace(/^\$/, '');
}
const MAX_CUSTOM_BOXES = 80;

/** Fill -> the key the rep types it under when making a copy. */
const ENTRY_FILLS = {
  homeowner_name: 'homeownerName', property_address: 'propertyAddress',
  signer_name: 'signerName', signer_role: 'signerRole',
  contract_price: 'contractPrice', down_payment: 'downPayment', balance_due: 'balanceDue',
  supplements: 'supplements', cosigner_name: 'cosignerName',
};

/** Fills drawn as a wrapped paragraph rather than one shrink-to-fit line. */
const PARAGRAPH_FILLS = ['supplements', 'custom_paragraph'];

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
  for (const fill of ['homeowner_name', 'property_address', 'signer_name', 'signer_role', 'cosigner_name']) {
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

/** A field's name as the rep gave it on the template ('' when none). */
function boxName(f) {
  return typeof (f && f.label) === 'string' ? f.label.replace(/\s+/g, ' ').trim() : '';
}

/**
 * The rep's values for the template's own named boxes, checked against the
 * template's fields (only boxes the template has are read). custom maps
 * field id -> typed text, or true / false for a ticked box.
 * Returns { values: { fieldId -> { text } | { checked: true } }, missing, error }.
 * missing lists the names of required boxes left blank.
 */
function readCustom(fields, custom) {
  const c = (custom && typeof custom === 'object') ? custom : {};
  const values = {};
  const missing = [];
  for (const f of Array.isArray(fields) ? fields : []) {
    if (!f || !Object.prototype.hasOwnProperty.call(c, f.id)) {
      if (f && CUSTOM_FILLS.includes(f.fill) && f.required === true) missing.push(boxName(f) || 'a typed box');
      continue;
    }
    const raw = c[f.id];
    if (f.fill === CHECK_FILL) {
      if (raw === true) values[f.id] = { checked: true };
      continue;
    }
    if (!CUSTOM_FILLS.includes(f.fill)) continue;
    const name = boxName(f) || 'A typed box';
    let text = '';
    if (f.fill === 'custom_paragraph') {
      text = typeof raw === 'string' ? raw.replace(/\r\n?/g, '\n').trim() : '';
      if (text.length > 3000) return { values, missing, error: name + ' is too long (3,000 characters at most).' };
    } else if (f.fill === 'custom_money') {
      const cents = parseDollars(raw);
      if (Number.isNaN(cents)) return { values, missing, error: name + ' is not an amount of money.' };
      text = cents == null ? '' : formatCents(cents);
    } else {
      text = cleanLine(raw, 240);
    }
    if (text) values[f.id] = { text };
    else if (f.required === true) missing.push(name);
  }
  return { values, missing, error: '' };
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
  const out = fields.map((f) => {
    const role = typeof f.role === 'string' && f.role ? f.role : 'signer';
    if (!SIGNER_ROLES.includes(role)) throw new Error('A box can belong to the homeowner or the co-owner only');
    const out = {
      id: f.id, type: f.type, page: f.page, x: f.x, y: f.y, w: f.w, h: f.h,
      required: f.required !== false,
      label: typeof f.label === 'string' ? f.label.slice(0, 200) : '',
      role,
    };
    if (f.fill != null && f.fill !== '') {
      if (!Object.prototype.hasOwnProperty.call(FILLS, f.fill)) throw new Error('Unknown fill: ' + String(f.fill).slice(0, 40));
      if (f.fill === CHECK_FILL ? f.type !== 'checkbox' : f.type !== 'text') {
        throw new Error(f.fill === CHECK_FILL ? 'A box ticked per copy must be a checkbox' : 'Only a text box can be filled in from the customer record');
      }
      out.fill = f.fill;
      out.role = 'signer';
      if (MONEY_FILLS.includes(f.fill) && f.noSymbol === true) out.noSymbol = true;
      // A named box keeps REQ (the rep must type it) or OPT (may stay blank);
      // every other fill is checked by planFill and a ticked box is never required.
      out.required = CUSTOM_FILLS.includes(f.fill) ? f.required === true : false;
      if (CUSTOM_FILLS.includes(f.fill) || f.fill === CHECK_FILL) {
        const name = boxName(f).slice(0, 80);
        if (!name) throw new Error('Give every typed or ticked box a name, so you know what to type in it');
        out.label = name;
      }
    }
    return out;
  });
  if (out.filter((f) => CUSTOM_FILLS.includes(f.fill) || f.fill === CHECK_FILL).length > MAX_CUSTOM_BOXES) {
    throw new Error('A template can have at most ' + MAX_CUSTOM_BOXES + ' typed and ticked boxes');
  }
  return out;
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
  const custom = o.custom || {};
  // The co-owner's boxes are used only when a co-owner name was typed.
  const secondSigner = !!typed.cosigner_name && fields.some((f) => !f.fill && f.role === SECOND_SIGNER);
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
    if (CUSTOM_FILLS.includes(f.fill) || f.fill === CHECK_FILL) {
      // readCustom checked these; a blank or unticked box stays empty.
      if (custom[f.id]) {
        const v = custom[f.id];
        values[f.id] = f.noSymbol === true && v.text ? { text: withoutSymbol(v.text) } : v;
        filled.push(f);
      }
      continue;
    }
    if (f.fill) {
      const v = source[f.fill] || '';
      if (!v) {
        if (!OPTIONAL_FILLS.includes(f.fill) && !missing.includes(f.fill)) missing.push(f.fill);
        continue;
      }
      values[f.id] = { text: f.noSymbol === true && MONEY_FILLS.includes(f.fill) ? withoutSymbol(v) : v };
      filled.push(f);
    } else if (f.role === SECOND_SIGNER && !secondSigner) {
      continue;
    } else {
      const g = Object.assign({}, f);
      delete g.fill;
      signerFields.push(g);
    }
  }
  return { values, filled, signerFields, missing, secondSigner };
}

/** Plain words for a refused fill. */
function describeMissing(missing, boxNames) {
  const names = (missing || []).map((m) => (FILLS[m] || m).toLowerCase()).concat(boxNames || []);
  return 'Fill in ' + names.join(', ') + ' before making a copy.';
}

/**
 * The people who sign a copy, in order: the signer (or homeowner), then the
 * co-owner when the plan uses the co-owner's boxes. -> [{ id, name }]
 */
function signersOf(values, secondSigner) {
  const first = signerOf(values);
  const out = [{ id: 'signer', name: first.name }];
  if (secondSigner && values && values.cosigner_name) out.push({ id: SECOND_SIGNER, name: values.cosigner_name });
  return out;
}

/** The template's named boxes, for the fill form: [{ id, label, fill, required }]. */
function customBoxes(fields) {
  return (Array.isArray(fields) ? fields : [])
    .filter((f) => f && (CUSTOM_FILLS.includes(f.fill) || f.fill === CHECK_FILL))
    .sort((a, b) => (a.page - b.page) || (b.y - a.y) || (a.x - b.x))
    .map((f) => ({ id: f.id, label: boxName(f), fill: f.fill, required: f.required === true }));
}

/** Whether a template has boxes for a co-owner to sign. */
function hasSecondSigner(fields) {
  return (Array.isArray(fields) ? fields : []).some((f) => f && !f.fill && f.role === SECOND_SIGNER);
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

/** May someone in `team` use this template because its owner shared it? */
function sharedWith(t, team) {
  return !!(t && t.shared === true && typeof team === 'string' && team && t.companyId === team);
}
/** Sharing is for whoever runs the company: its owner, a company_admin or a manager. */
function canShare(uid, claims, team) {
  const role = (claims && claims.role) || '';
  if (!team || role === 'viewer') return false;
  return team === uid || role === 'company_admin' || role === 'manager';
}

module.exports = {
  sharedWith, canShare,
  FILLS, ENTRY_FILLS, PARAGRAPH_FILLS, CUSTOM_FILLS, CHECK_FILL, OPTIONAL_FILLS, SIGNER_ROLES, SECOND_SIGNER, MONEY_FILLS, REPLACEABLE, ID_RE, isOwnTemplatePath, cleanSignatory,
  propertyAddress, formatToday, sanitizeTemplateFields, planFill, describeMissing,
  parseDollars, formatCents, readEntries, layoutParagraph, fillsUsed, signerOf, withCardFeeAddendum,
  readCustom, signersOf, customBoxes, hasSecondSigner, boxName,
};

/**
 * clause-set.js — the versioned registry of the legal clauses a document carries
 * (Jo, 2026-11-18, template/liability overhaul, phase 1: evidence and clause
 * foundation).
 *
 * WHAT IT IS. A small lookup: clause id -> { id, version, ref, text per variant },
 * plus describeFor({ state, paymentSource }) which names the clauses (id +
 * version) a document of that kind carries today. A signed record stamps the
 * answer (CLAUSE_SET_VERSION + the refs) so "which wording was in force" stops
 * depending on a mutable company profile.
 *
 * WHAT IT IS NOT. It holds NO new wording. Every text below is read from
 * ky-insurance-law.js (the statutory text and the one Payment clause), never
 * retyped, so a template that already prints these sentences and this registry
 * can never disagree. Phase 2 (flag docClauseSetV1) prints the v1 set from
 * clause-set-text.js through renderV1; the six clauses below are unchanged. Bump CLAUSE_SET_VERSION whenever a clause is added, removed or reworded.
 *
 * ONE MODULE, TWO COPIES (same pattern as ky-insurance-law.js). The browser
 * loads docs/pro/js/clause-set.js (window.NBDClauseSet, after
 * ky-insurance-law.js); Cloud Functions require functions/clause-set.js
 * (functions/ deploys on its own and cannot reach docs/). The test pins the two
 * byte-identical after EOL normalisation: edit this one, then copy it over.
 *
 * FAIL CLOSED. An unreadable state, or an unknown payment source, gets the
 * stricter set (Kentucky, insurance), exactly as ky-insurance-law.js classify()
 * does: the extra notices cost nothing on another state's paper, their absence
 * can void a Kentucky contract.
 */
(function (root, factory) {
  var node = typeof module === 'object' && module.exports;
  var law = node ? require('./ky-insurance-law') : (root && root.NBDJurisdiction);
  var text = node ? require('./clause-set-text') : (root && root.NBDClauseText);
  var api = factory(law || {}, text || {});
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.NBDClauseSet = api;
})(typeof window !== 'undefined' ? window : null, function (K, TX) {
  'use strict';

  // CS-2026-12-21.1: PARTY-1 v2 names the party from the company's legal identity (no d/b/a unless the company turns it on).
  var CLAUSE_SET_VERSION = 'CS-2026-12-21.1';

  // Variants a clause can apply under. 'all' = every contract; 'ky' = Kentucky or
  // an unreadable state; 'ky_insurance' = Kentucky (or unreadable) AND insurance
  // (or an unknown payment source).
  var VARIANTS = ['all', 'ky', 'ky_insurance'];

  function clause(id, version, variant, text) {
    var t = {};
    t[variant] = typeof text === 'string' ? text : '';
    return { id: id, version: version, ref: id + '_V' + version, variant: variant, text: t };
  }

  // Order is the order describeFor lists them in.
  var REGISTRY = {
    PAYMENT: clause('PAYMENT', 1, 'all', K.PAYMENT_CLAUSE),
    FTC_COOLING_OFF: clause('FTC_COOLING_OFF', 1, 'all', K.FTC_STATEMENT),
    KY_HOME_SOLICITATION: clause('KY_HOME_SOLICITATION', 1, 'ky', K.KY_HSSA_TEXT),
    KY_INS_NOTICE_CANCEL: clause('KY_INS_NOTICE_CANCEL', 1, 'ky_insurance', K.KY_NOTICE_CANCEL),
    KY_INS_NOTICE_NO_ASSIGNMENT: clause('KY_INS_NOTICE_NO_ASSIGNMENT', 1, 'ky_insurance', K.KY_NOTICE_NO_ASSIGNMENT),
    KY_INS_LIEN: clause('KY_INS_LIEN', 1, 'ky_insurance', K.KY_LIEN_CLAUSE)
  };

  function _state(s) {
    var v = String(s == null ? '' : s).trim().toUpperCase();
    if (v === 'KENTUCKY') return 'KY';
    if (v === 'OHIO') return 'OH';
    return /^[A-Z]{2}$/.test(v) ? v : '';
  }

  function _source(s) {
    var v = String(s == null ? '' : s).trim().toLowerCase();
    if (v === 'cash') return 'cash';
    if (v === 'insurance') return 'insurance';
    if (v === 'financed' || v === 'finance' || v === 'financing') return 'financed';
    return '';
  }

  /**
   * The clauses a document of this kind carries.
   * -> { clauseSetVersion, state, paymentSource, failClosed, clauses: [{ id, version, ref }] }
   * state / paymentSource come back normalised ('' = unreadable, which selected
   * the stricter set: failClosed true).
   */
  function describeFor(opts) {
    var o = opts || {};
    var state = _state(o.state);
    var source = _source(o.paymentSource);
    var ky = state === 'KY' || state === '';
    var insurance = source === 'insurance' || source === '';
    var live = { all: true, ky: ky, ky_insurance: ky && insurance };
    var clauses = [];
    Object.keys(REGISTRY).forEach(function (k) {
      var c = REGISTRY[k];
      if (live[c.variant]) clauses.push({ id: c.id, version: c.version, ref: c.ref });
    });
    return {
      clauseSetVersion: CLAUSE_SET_VERSION,
      state: state,
      paymentSource: source,
      failClosed: state === '' || source === '',
      clauses: clauses
    };
  }

  /** The registered text of one clause ('' when the id or variant is unknown). */
  function textFor(id, variant) {
    var c = Object.prototype.hasOwnProperty.call(REGISTRY, id) ? REGISTRY[id] : null;
    return c && typeof c.text[variant] === 'string' ? c.text[variant] : '';
  }

  /** Every registered clause as { id, version, ref, variant, text }. */
  function all() {
    return Object.keys(REGISTRY).map(function (k) {
      var c = REGISTRY[k];
      return { id: c.id, version: c.version, ref: c.ref, variant: c.variant, text: c.text[c.variant] };
    });
  }

  // ───────────────────────── v1 clause set (phase 2, flag docClauseSetV1) ─────────────────────────
  // The wording is in clause-set-text.js. Statutory text is NEVER retyped: those clauses are 'byRef'
  // and the document prints the shipped module blocks exactly as before.
  var T = (TX && TX.CLAUSES) || {};

  // NBD's own numbers. A tenant never inherits these (paymentTermsFor). null = not set yet.
  var NBD_PAYMENT_TERMS_DEFAULTS = {
    lateGraceDays: 15, lateInterestPct: 8, disputeDays: 10, finalPaymentDays: 7, punchListDays: 3,
    pauseNoticeDays: 5, restockPct: 15, cardFeePct: 3, deckingPerSheetCents: null,
    deckingSheetsBeforeChangeOrder: 10, atticFreeCheckDays: 3, claimNoticeDays: 30
  };
  var PT_FIELDS = Object.keys(NBD_PAYMENT_TERMS_DEFAULTS);
  // Fields a printed clause needs, by clause id (cardFeePct 0 is a valid "off", so it is never "missing").
  var NEEDS = {
    'PAY-3': ['finalPaymentDays'], 'PAY-4': ['finalPaymentDays', 'punchListDays'], 'PAY-5': ['disputeDays'],
    'LATE-1': ['lateGraceDays', 'lateInterestPct'], 'LATE-6': ['pauseNoticeDays'], 'MAT-1': ['restockPct'],
    'CO-2': ['deckingPerSheetCents', 'deckingSheetsBeforeChangeOrder'], 'WAR-3': ['claimNoticeDays']
  };
  // Sanity bounds only (review 2026-11-18, item 3): a real number (never a string, boolean, array or NaN) in a range a
  // contract could mean. These are NOT the legal ceilings; counsel decides interest caps. [min, max, integerOnly]
  var PT_BOUNDS = {
    lateGraceDays: [0, 365, true], lateInterestPct: [0, 100, false], disputeDays: [0, 365, true], finalPaymentDays: [0, 365, true],
    punchListDays: [0, 365, true], pauseNoticeDays: [0, 365, true], restockPct: [0, 100, false], cardFeePct: [0, 10, false],
    deckingPerSheetCents: [0, 100000, true], deckingSheetsBeforeChangeOrder: [1, 200, true], atticFreeCheckDays: [1, 365, true],
    claimNoticeDays: [0, 365, true]
  };
  function _numOk(v, field) {
    var b = Object.prototype.hasOwnProperty.call(PT_BOUNDS, field) ? PT_BOUNDS[field] : null;
    if (!b || typeof v !== 'number' || !isFinite(v)) return false;
    if (v < b[0] || v > b[1]) return false;
    return !b[2] || Math.floor(v) === v;
  }

  /** The tenant's terms: its own fields only, over NBD's defaults for the NBD tenant only. */
  function paymentTermsFor(profileTerms, isNbd) {
    var own = profileTerms && typeof profileTerms === 'object' ? profileTerms : {};
    var out = {};
    PT_FIELDS.forEach(function (k) {
      out[k] = own[k] !== undefined && own[k] !== null && own[k] !== '' ? own[k] : (isNbd ? NBD_PAYMENT_TERMS_DEFAULTS[k] : null);
    });
    return out;
  }

  // Order, section titles and by-reference clauses of the printed set.
  var SECTIONS = [
    ['Terms of Payment', ['PAY-1', 'PAY-2', 'PAY-3', 'PAY-4', 'PAY-5', 'PAY-6', 'PAY-7', 'LATE-1', 'LATE-3', 'LATE-4', 'LATE-5', 'LATE-6']],
    ['Warranty Terms', ['WAR-1', 'WAR-2', 'WAR-3', 'WAR-4', 'WAR-5', 'WAR-6', 'WAR-7']],
    ['Change Orders and Hidden Conditions', ['CO-1', 'CO-2', 'CO-3']],
    ['Schedule, Access and Permits', ['SCH-1', 'SCH-2', 'SCH-3']],
    ['Materials, Special Orders and Restocking', ['MAT-1']],
    ['Insurance Jobs', ['INS-1', 'INS-2', 'INS-3', 'INS-4', 'INS-5']],
    ["Mechanic's Liens", ['LIEN-1', 'LIEN-2', 'LIEN-3', 'LIEN-4', 'LIEN-5']],
    ['Subcontractors', ['SUB-1']],
    ['Dispute Resolution and General Terms', ['DISP-1', 'DISP-3', 'DISP-4', 'DISP-6', 'DISP-8']],
    ['E-Signature, Contact and Photos', ['ESIGN-1', 'ESIGN-2', 'MEDIA-1']],
    ['Cancellation', ['CANC-1']]
  ];
  var BYREF = {
    'PAY-2': 'deposit rule', 'WAR-4': 'tier settings',
    'INS-1': 'PAYMENT', 'INS-3': 'KY notices', 'INS-4': 'KY notices and form', 'LIEN-3': 'KY lien sentence',
    'CANC-1': 'cancel packet'
  };
  var BYREF_PRINTS = { 'PAY-2': 'all', 'WAR-4': 'warranty', 'INS-1': 'ins', 'INS-3': 'ky_ins', 'INS-4': 'ky_ins', 'LIEN-3': 'ky_ins', 'CANC-1': 'all' };

  /** 'KY' or 'OH' (any other state reads as OH) and cash / insurance / financed, failing closed. */
  function variantOf(opts) {
    var o = opts || {};
    var st = _state(o.state), src = _source(o.paymentSource);
    var ky = st === 'KY' || st === '';
    var source = src === '' ? 'insurance' : src;
    return { state: ky ? 'KY' : 'OH', source: source, key: (ky ? 'KY' : 'OH') + '.' + source,
      ky: ky, ins: source === 'insurance', fin: source === 'financed', kyIns: ky && source === 'insurance',
      failClosed: st === '' || src === '' };
  }
  function _prints(rule, v, o) {
    switch (rule) {
      case 'all': return true;
      case 'non_ky': return !v.ky;
      case 'ky_noins': return v.ky && !v.ins;
      case 'ins': return v.ins;
      case 'ky_ins': return v.kyIns;
      case 'ins_or_fin': return v.ins || v.fin;
      case 'milestones': return !!(o.facts && o.facts.milestones && o.facts.milestones.length);
      case 'warranty': return o.hasWarranty !== false;
      default: return false;
    }
  }
  // party: the party block (partyFor); none = NBD, as build() reads it.
  function _partOk(only, v, terms, party) {
    if (!only) return true;
    if (only === 'nbd') return true;
    var nbd = party ? !!party.isNbd : true;
    if (only === 'nbd_ky') return nbd && v.ky;
    if (only === 'not_nbd_ky') return !(nbd && v.ky);
    if (only === 'ky') return v.ky;
    if (only === 'ky_ins') return v.kyIns;
    if (only === 'fin') return v.fin;
    if (only === 'cardfee') return _numOk(terms.cardFeePct, 'cardFeePct') && terms.cardFeePct > 0 && !v.kyIns;
    return false;
  }
  function _money(c) {
    var n = Math.round(Number(c)), d = Math.floor(n / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return '$' + d + '.' + ('0' + (n % 100)).slice(-2);
  }
  var ENT_TOKEN = '{{entity}}';
  // ONE pass over the TEMPLATE text (review 2026-11-18, item 7). A value (a name, an address) is inserted once and
  // never rescanned, so a name typed as a token cannot expand, and the word NBD inside a name is not rewritten: the
  // defined term NBD -> Contractor is applied to the template BEFORE any value goes in, and replacements are
  // functions, so a dollar-ampersand in a name prints as typed.
  function _reEsc(s) { return String(s).replace(/[.*+?^$()|[\]{}\\]/g, '\\$&'); }
  var FILL_TOKENS = '\\{\\{cfg(\\$?):([A-Za-z]+)\\}\\}|\\{\\{(owner name\\(s\\)|property address|date|company phone|entity|party)\\}\\}';
  function _fill(text, terms, facts, party) {
    var f = facts || {};
    var ms = f.milestones && f.milestones.length ? f.milestones.join(', ') : null;
    var s = party && !party.isNbd ? String(text).replace(/\bNBD\b/g, 'Contractor') : String(text);
    var re = new RegExp((ms && TX.MILESTONES ? '(' + _reEsc(TX.MILESTONES) + ')|' : '()') + FILL_TOKENS, 'g');
    return s.replace(re, function (m, msTok, money, k, name) {
      if (msTok) return ms;
      if (k) return _numOk(terms[k], k) ? (money ? _money(terms[k]) : String(terms[k])) : '{{' + k + '}}';
      if (name === 'owner name(s)') return f.ownerNames == null ? m : String(f.ownerNames);
      if (name === 'property address') return f.propertyAddress == null ? m : String(f.propertyAddress);
      if (name === 'date') return f.date == null ? m : String(f.date);
      if (name === 'company phone') return f.companyPhone ? String(f.companyPhone) : m;
      if (name === 'entity') return party && party.entity ? String(party.entity) : m;
      if (name === 'party') return party && party.description ? String(party.description) : m;
      return m;
    });
  }
  /** A user-supplied string made safe to carry into a document that is scanned for {{tokens}}: the braces are separated. */
  function plain(v) { return String(v == null ? '' : v).split('{{').join('{\u200b{'); }
  // ── Company legal identity (J-053, Joe 2026-12-21) ─────────────────────────────────────────────────────────────────
  // Settings > Company Profile > Legal name & d/b/a writes these on companyProfile.brand: entityName, entityType,
  // formationState, signerName, signerTitle, dbas [{ name, states }], dbaPrint, dbaOn. A d/b/a prints only when
  // ALL of these hold: dbaPrint is true, the kind of paper is in dbaOn, and a d/b/a lists the job state (or ALL).
  // Anything else, an unread state included, prints the legal name alone (fail closed). Every company starts with
  // dbaPrint off. A blank field of NBD falls back to its own legal identity; a blank of any other company stays blank.
  var NBD_IDENTITY = { entity: 'No Big Deal Solutions LLC', entityType: 'llc', formationState: 'KY', signer: 'Jonathan Deal', signerTitle: 'Managing Member' };
  // The papers a d/b/a can print on: the contract (and its e-sign PDF), the cancellation notice, the phase 5 forms.
  var DBA_KINDS = ['contract', 'cancelNotice', 'forms'];
  // entityType -> the words after "a <State>". A sole proprietor is not an entity, so it gets no phrase.
  var ENTITY_TYPES = { llc: 'limited liability company', corporation: 'corporation', partnership: 'partnership', sole_proprietor: '' };
  var STATE_NAMES = { AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado',
    CT: 'Connecticut', DE: 'Delaware', DC: 'District of Columbia', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho',
    IL: 'Illinois', IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland',
    MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska',
    NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York', NC: 'North Carolina',
    ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina',
    SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington',
    WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming' };
  var DBA_MAX = 5, NAME_MAX = 120;
  function _str(v, max) { return typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max || NAME_MAX) : ''; }
  function _stateCode(v) { var s = _str(v, 3).toUpperCase(); return s === 'ALL' || STATE_NAMES[s] ? s : ''; }
  function _formedIn(v) { var c = _stateCode(v); return c === 'ALL' ? '' : c; }
  /** The d/b/a list of the company, cleaned: at most DBA_MAX, each { name, states }, states known two-letter codes or ALL. */
  function dbaListOf(brand) {
    var b = brand || {};
    var out = [];
    if (Array.isArray(b.dbas)) {
      b.dbas.forEach(function (d) {
        var name = _str(d && d.name);
        if (!name || out.length >= DBA_MAX || out.some(function (x) { return x.name === name; })) return;
        var states = [];
        (Array.isArray(d.states) ? d.states : []).forEach(function (s) { var c = _stateCode(s); if (c && states.indexOf(c) === -1) states.push(c); });
        out.push({ name: name, states: states });
      });
    } else if (_str(b.dbaName)) {
      // The older single field: kept as a d/b/a with no state, so it never prints until a state is ticked.
      out.push({ name: _str(b.dbaName), states: [] });
    }
    return out;
  }
  /** The legal identity of the company, every field read from the brand (NBD defaults where NBD left one blank). */
  function identityFor(brand, isNbd) {
    var b = brand || {};
    var N = isNbd ? NBD_IDENTITY : {};
    var type = _str(b.entityType, 20).toLowerCase();
    return {
      isNbd: !!isNbd,
      entity: _str(b.entityName) || N.entity || _str(b.legalName),
      entityType: Object.prototype.hasOwnProperty.call(ENTITY_TYPES, type) ? type : (N.entityType || ''),
      formationState: _formedIn(b.formationState) || N.formationState || '',
      signer: _str(b.signerName) || N.signer || '',
      signerTitle: _str(b.signerTitle, 60) || N.signerTitle || '',
      dbas: dbaListOf(b),
      dbaPrint: b.dbaPrint === true,
      dbaOn: Array.isArray(b.dbaOn) ? DBA_KINDS.filter(function (k) { return b.dbaOn.indexOf(k) !== -1; }) : DBA_KINDS.slice()
    };
  }
  /** The d/b/a this paper prints, or '' (switch off, kind not chosen, or no d/b/a for this state). */
  function dbaFor(id, opts) {
    var o = opts || {};
    if (!id || id.dbaPrint !== true) return '';
    var kind = DBA_KINDS.indexOf(o.kind) !== -1 ? o.kind : 'contract';
    if (id.dbaOn.indexOf(kind) === -1) return '';
    var st = _stateCode(o.state);
    var hit = id.dbas.filter(function (d) {
      return d.name !== id.entity && (d.states.indexOf('ALL') !== -1 || (st && st !== 'ALL' && d.states.indexOf(st) !== -1));
    })[0];
    return hit ? hit.name : '';
  }
  /** The Parties clause name: legal name, then "a Kentucky limited liability company", then the d/b/a if any. */
  function describeParty(id, dba) {
    if (!id || !id.entity) return '';
    var phrase = ENTITY_TYPES[id.entityType] || '';
    var stName = STATE_NAMES[id.formationState] || '';
    var kind = phrase && stName ? ', ' + (/^[AEIOU]/.test(stName) ? 'an ' : 'a ') + stName + ' ' + phrase : '';
    return id.entity + kind + (dba ? ', doing business as ' + dba : '');
  }
  /**
   * The company signer line on signed paper: signer, title, legal name (NBD: Jonathan Deal, Managing Member, the LLC). Blank if the
   * signer, title or legal name is not set (the caller keeps "Authorized <seal> Representative").
   */
  function signerLineFor(brand, isNbd) {
    var id = identityFor(brand, isNbd);
    return id.signer && id.signerTitle && id.entity ? id.signer + ', ' + id.signerTitle + ', ' + id.entity : '';
  }
  /**
   * The party block: names and the signature line, from the brand (no NBD names for another tenant).
   * opts.state is the job state, opts.kind one of DBA_KINDS (default contract): together they decide the d/b/a.
   */
  function partyFor(brand, isNbd, opts) {
    var id = identityFor(brand, isNbd);
    var dba = dbaFor(id, opts);
    var nameLine = dba ? id.entity + ' d/b/a ' + dba : id.entity;
    var by = 'By: ' + (id.signer ? id.signer : '______________') + (id.signerTitle ? ', ' + id.signerTitle : '');
    return { isNbd: !!isNbd, entity: id.entity, dba: dba, signer: id.signer, signerTitle: id.signerTitle, nameLine: nameLine,
      description: describeParty(id, dba), byLine: by, signerLabel: nameLine + ' - ' + by };
  }

  /**
   * The one-line pointer an invoice or Payment Agreement prints under flag docClauseSetV1 instead of its own late
   * charge wording (packet LATE-4: "The invoice then says only ..."). '' when the wording did not load.
   */
  function lateInvoiceLine() {
    var c = T['LATE-4'];
    return c && typeof c.invoiceLine === 'string' ? c.invoiceLine : '';
  }

  /**
   * The ESIGN-1 sentence the in-person "I agree to sign electronically" tick shows and the evidence records
   * (Jo's decision Q62, flag docClauseSetV1). Verbatim from the wording table; another tenant reads "Contractor" for the
   * defined term NBD, the same mechanical substitution every clause gets. '' when the wording did not load.
   */
  function esignConsentText(isNbd) {
    var c = T && T['ESIGN-1'];
    var s = c && c.parts && c.parts[0] && c.parts[0].text;
    if (typeof s !== 'string' || !s) return '';
    return isNbd === false ? s.replace(/\bNBD\b/g, 'Contractor') : s;
  }

  /**
   * The v1 set for one document. opts = { state, paymentSource, terms (paymentTermsFor), facts, party, hasWarranty }
   * -> { clauseSetVersion, variant, failClosed, refs: ['PAY-4_V1', ...], missing: [field], sections:
   *      [{ title, items: [{ id, ref, byRef, paragraphs: [text] }] }], sectionOf: {id: title} }
   */
  function renderV1(opts) {
    // Fail closed (review 2026-11-18, item 5): with no wording table the set would silently print nothing and the
    // legacy sections it replaces would be gone. A caller must never get an empty set back.
    if (!T || !Object.keys(T).length) throw new Error('clause wording did not load');
    var o = opts || {};
    var v = variantOf(o);
    var terms = o.terms || {};
    var party = o.party || null;
    var refs = [], missing = [], sections = [];
    function note(id, need) {
      (need || []).forEach(function (k) {
        var bad = k === 'deckingPerSheetCents' ? !_numOk(terms[k], k) || Number(terms[k]) <= 0 : !_numOk(terms[k], k);
        if (bad && missing.indexOf(k) === -1) missing.push(k);
      });
    }
    var partyClause = T['PARTY-1'];
    var partyItem = null;
    if (partyClause) {
      var wantNbd = party ? !!party.isNbd : true;
      var pp = partyClause.parts.filter(function (p) { return p.only === (wantNbd ? 'nbd' : 'tenant'); })[0];
      partyItem = { id: 'PARTY-1', ref: 'PARTY-1_V' + partyClause.version, byRef: false, paragraphs: [_fill(pp.text, terms, o.facts, party)] };
      refs.push(partyItem.ref);
    }
    SECTIONS.forEach(function (sec) {
      var items = [];
      sec[1].forEach(function (id) {
        var c = T[id], item = null;
        if (BYREF[id] !== undefined) {
          // o.printed (review 2026-11-18, item 1): the by-reference blocks THIS document actually carries. Given, a
          // by-reference clause is listed only when the caller says its block printed; absent, the rule decides.
          if (_prints(BYREF_PRINTS[id], v, o) && (!o.printed || o.printed[id] === true)) item = { id: id, ref: id + '_V1', byRef: true, paragraphs: [] };
        } else if (c && _prints(c.prints, v, o)) {
          var paras = [];
          c.parts.forEach(function (p) { if (_partOk(p.only, v, terms, party)) paras.push(_fill(p.text, terms, o.facts, party)); });
          if (paras.length) { item = { id: id, ref: id + '_V' + c.version, byRef: false, paragraphs: paras }; note(id, NEEDS[id]); }
        }
        if (item) { items.push(item); refs.push(item.ref); }
      });
      if (items.length) sections.push({ title: sec[0], items: items });
    });
    return { clauseSetVersion: CLAUSE_SET_VERSION, variant: v.key, failClosed: v.failClosed, refs: refs, missing: missing, party: partyItem, partyBlock: party, sections: sections };
  }

  /** The fields a document of this kind still needs from Company Profile (empty = ready). */
  function missingConfig(opts) { return renderV1(opts).missing; }

  /** describeFor for a document that prints the v1 set: the legacy statutory refs plus every v1 ref. */
  function describeV1(opts) {
    var base = describeFor(opts);
    var r = renderV1(opts);
    var have = {};
    var clauses = base.clauses.slice();
    clauses.forEach(function (c) { have[c.ref] = true; });
    r.refs.forEach(function (ref) {
      if (have[ref]) return;
      var m = /^(.*)_V(\d+)$/.exec(ref);
      clauses.push({ id: m[1], version: Number(m[2]), ref: ref });
    });
    return { clauseSetVersion: CLAUSE_SET_VERSION, state: base.state, paymentSource: base.paymentSource, failClosed: base.failClosed, clauses: clauses };
  }

  /**
   * The wording of ONE v1 clause as a document that quotes it prints it (phase 5 forms): the same fill as renderV1, but
   * for a named clause regardless of its "prints" rule. [] for an unknown or by-reference clause. opts = { state,
   * paymentSource, terms, facts, party }. A number that is not set stays a {{token}} (the send check refuses it).
   */
  function textV1(id, opts) {
    var c = Object.prototype.hasOwnProperty.call(T, id) ? T[id] : null;
    if (!c || !Array.isArray(c.parts)) return [];
    var o = opts || {};
    var v = variantOf(o);
    var terms = o.terms || {};
    var out = [];
    c.parts.forEach(function (p) { if (_partOk(p.only, v, terms, o.party || null)) out.push(_fill(p.text, terms, o.facts, o.party || null)); });
    return out;
  }

  return {
    CLAUSE_SET_VERSION: CLAUSE_SET_VERSION,
    VARIANTS: VARIANTS.slice(),
    REGISTRY: REGISTRY,
    describeFor: describeFor,
    textFor: textFor,
    lateInvoiceLine: lateInvoiceLine,
    esignConsentText: esignConsentText,
    all: all,
    NBD_PAYMENT_TERMS_DEFAULTS: NBD_PAYMENT_TERMS_DEFAULTS,
    PT_FIELDS: PT_FIELDS,
    numOk: _numOk,
    plain: plain,
    paymentTermsFor: paymentTermsFor,
    variantOf: variantOf,
    partyFor: partyFor,
    identityFor: identityFor,
    dbaListOf: dbaListOf,
    dbaFor: dbaFor,
    describeParty: describeParty,
    signerLineFor: signerLineFor,
    DBA_KINDS: DBA_KINDS.slice(),
    ENTITY_TYPES: Object.keys(ENTITY_TYPES),
    STATE_NAMES: STATE_NAMES,
    renderV1: renderV1,
    missingConfig: missingConfig,
    describeV1: describeV1,
    textV1: textV1,
    V1_IDS: Object.keys(T).concat(Object.keys(BYREF)).filter(function (x, i, a) { return a.indexOf(x) === i; })
  };
});

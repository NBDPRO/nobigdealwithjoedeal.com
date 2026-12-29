/**
 * template-builder-core.js — the rules and the renderer behind /pro/template-builder
 * (2026-12-22, J-055, flag templateBuilder).
 *
 * A template is plain data: a name, a look, and an ordered list of blocks. This
 * file turns that data into the page a customer or a crew sees. It is pure (no
 * DOM, no network), so the page, the tests and any later caller share one renderer.
 *
 * What it guarantees:
 *   - sanitizeTemplate / sanitizeLook: only known keys, kinds and lengths survive,
 *     on load and on save. Stored data is never trusted.
 *   - render(): every typed or stored string is escaped. {{details}} are filled in
 *     ONE pass, so a customer named "{{property address}}" prints as typed.
 *   - The company's own brand only: colours, logo, badges and contact lines come
 *     from the brand passed in (window._brand() on the page, which already blanks
 *     NBD's identity for every other company). Nothing here names a company.
 *   - findProblems(): what stops a copy from being filed. A page that reads like a
 *     contract is stopped, because contracts carry the state cancellation forms and
 *     those live in Roofing Contract and PDF Templates, not here.
 *
 * Money is added up in cents.
 *
 * window.NBDTemplateBuilder in the browser, module.exports in Node.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  if (root) root.NBDTemplateBuilder = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  var VERSION = 1;
  var MAX = { name: 120, desc: 300, label: 120, line: 400, text: 6000, blocks: 60, items: 60, cols: 6, rows: 60, options: 12, slots: 12, sigs: 4 };
  // Storage rules cap a document at 5 MB; stop a little under it.
  var MAX_HTML_BYTES = 4.5 * 1024 * 1024;

  // ── Small helpers ────────────────────────────────────────────────
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  // Control characters out (newline and tab stay), then trimmed to length.
  function str(v, max) {
    return String(v == null ? '' : v).replace(/\r\n?/g, '\n')
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').slice(0, max);
  }
  function oneLine(v, max) { return str(v, max).replace(/\s*\n\s*/g, ' '); }
  function int(v, lo, hi, dflt) {
    var n = Math.round(Number(v));
    return isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
  }
  function pick(v, list, dflt) { return list.indexOf(v) === -1 ? dflt : v; }
  function list(v, max) { return Array.isArray(v) ? v.slice(0, max) : []; }
  function newId(prefix) {
    return (prefix || 'b') + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }
  function safeId(v, prefix) { return /^[A-Za-z0-9_-]{1,40}$/.test(String(v || '')) ? String(v) : newId(prefix); }
  // "Shingle Color " and "shingle_color" are the same detail.
  function keyOf(label) { return String(label == null ? '' : label).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); }

  function cents(v) {
    var s = String(v == null ? '' : v).trim();
    if (!/^-?\$?\s*-?[\d,]*\.?\d+$/.test(s)) return null;
    var n = Number(s.replace(/[$,\s]/g, ''));
    return isFinite(n) ? Math.round(n * 100) : null;
  }
  function moneyFromCents(c) {
    return (c < 0 ? '-' : '') + '$' + (Math.abs(c) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  // A typed amount as people read it; anything that is not a number prints as typed.
  function moneyText(v) { var c = cents(v); return c == null ? String(v == null ? '' : v).trim() : moneyFromCents(c); }
  // A date box's "2027-01-08" written out. Anything else prints as typed.
  function dateText(v) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v == null ? '' : v).trim());
    if (!m) return String(v == null ? '' : v).trim();
    return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });
  }

  // ── Looks ────────────────────────────────────────────────────────
  // Colours and fonts are NOT here on purpose: they come from the company's
  // brand, so every page matches. A look only decides how the page is laid out.
  var LOOK_OPTIONS = {
    header: [['letterhead', 'Logo left, contact right'], ['band', 'Color band'], ['center', 'Centered logo'], ['plain', 'Name only']],
    headings: [['line', 'Short accent line'], ['number', 'Numbered'], ['bar', 'Filled bar'], ['simple', 'Plain']],
    size: [['small', 'Small'], ['normal', 'Normal'], ['large', 'Large']],
    spacing: [['tight', 'Tight'], ['normal', 'Normal'], ['roomy', 'Roomy']],
    ink: [['color', 'Full color'], ['saver', 'Ink saver (black)']]
  };
  var LOOK_SWITCHES = [['showDate', 'Show the date'], ['showFooter', 'Contact line at the bottom'], ['showTagline', 'Tagline'], ['showBadges', 'Certification badges']];
  var DEFAULT_LOOK = Object.freeze({ header: 'letterhead', headings: 'number', size: 'normal', spacing: 'normal', ink: 'color', showDate: true, showFooter: true, showTagline: false, showBadges: false });
  var READY_LOOKS = [
    { id: 'standard', name: 'House standard', look: {} },
    { id: 'bold', name: 'Bold', look: { header: 'band', headings: 'bar', showTagline: true } },
    { id: 'clean', name: 'Clean', look: { header: 'center', headings: 'line', spacing: 'roomy' } },
    { id: 'large', name: 'Large print', look: { header: 'letterhead', headings: 'line', size: 'large', spacing: 'roomy' } },
    { id: 'field', name: 'Field sheet', look: { header: 'plain', headings: 'simple', size: 'normal', spacing: 'tight', ink: 'saver' } }
  ];
  function sanitizeLook(look) {
    var l = look && typeof look === 'object' ? look : {};
    var out = {};
    Object.keys(LOOK_OPTIONS).forEach(function (k) {
      out[k] = pick(l[k], LOOK_OPTIONS[k].map(function (o) { return o[0]; }), DEFAULT_LOOK[k]);
    });
    LOOK_SWITCHES.forEach(function (s) { out[s[0]] = typeof l[s[0]] === 'boolean' ? l[s[0]] : DEFAULT_LOOK[s[0]]; });
    return out;
  }

  // ── Details the CRM already knows ────────────────────────────────
  var DETAILS = [
    { key: 'customer name', label: 'Customer name', from: 'customer' },
    { key: 'first name', label: 'First name', from: 'customer' },
    { key: 'property address', label: 'Property address', from: 'customer' },
    { key: 'customer phone', label: 'Customer phone', from: 'customer' },
    { key: 'customer email', label: 'Customer email', from: 'customer' },
    { key: 'today', label: 'Today', from: 'page' },
    { key: 'your name', label: 'Your name', from: 'page' },
    { key: 'company name', label: 'Company name', from: 'company' },
    { key: 'company phone', label: 'Company phone', from: 'company' },
    { key: 'company email', label: 'Company email', from: 'company' },
    { key: 'company website', label: 'Company website', from: 'company' }
  ];
  function detailFor(key) { return DETAILS.filter(function (d) { return d.key === key; })[0] || null; }

  /** What the CRM can fill in for one customer. Everything stays editable on the fill form. */
  function buildDetails(o) {
    var c = (o && o.customer) || {}, b = (o && o.brand) || {}, contact = b.contact || {};
    var s = function (v) { return typeof v === 'string' ? v.trim() : ''; };
    var first = s(c.firstName);
    var name = (first + ' ' + s(c.lastName)).trim() || s(c.name) || s(c.customerName);
    var addr = s(c.address), city = s(c.city);
    // Many records hold the whole address in one line; add the city only when it is missing.
    if (addr && city && addr.toLowerCase().indexOf(city.toLowerCase()) === -1) addr += ', ' + city;
    return {
      'customer name': name, 'first name': first || name.split(' ')[0] || '',
      'property address': addr, 'customer phone': s(c.phone), 'customer email': s(c.email),
      'today': s(o && o.today), 'your name': s(o && o.userName),
      'company name': s(b.legalName) || s(b.displayName),
      'company phone': s(contact.phone), 'company email': s(contact.email), 'company website': s(contact.website)
    };
  }

  // ── Blocks ───────────────────────────────────────────────────────
  var FIELD_KINDS = [['text', 'One line'], ['long', 'Paragraph'], ['money', 'Amount'], ['date', 'Date'], ['choice', 'Pick one'], ['check', 'Tick box']];
  var COLUMN_KINDS = [['text', 'Words'], ['qty', 'Number'], ['money', 'Amount']];
  function vals(pairs) { return pairs.map(function (p) { return p[0]; }); }

  var BLOCKS = {
    heading: { label: 'Heading', hint: 'A section title',
      make: function () { return { text: 'New section' }; },
      clean: function (b) { return { text: oneLine(b.text, MAX.label) }; } },
    text: { label: 'Text', hint: 'Paragraphs and lists. Start a line with - for a bullet or 1. for a number.',
      make: function () { return { text: '' }; },
      clean: function (b) { return { text: str(b.text, MAX.text) }; } },
    fields: { label: 'Fill-in boxes', hint: 'Boxes you type into for each customer',
      make: function () { return { columns: 2, items: [{ id: newId('f'), label: 'New box', kind: 'text' }] }; },
      clean: function (b) {
        return { columns: int(b.columns, 1, 2, 2), items: list(b.items, MAX.items).map(function (f) {
          f = f || {};
          var out = { id: safeId(f.id, 'f'), label: oneLine(f.label, MAX.label), kind: pick(f.kind, vals(FIELD_KINDS), 'text') };
          if (f.required === true) out.required = true;
          if (out.kind === 'choice') out.options = list(f.options, MAX.options).map(function (x) { return oneLine(x, MAX.label); }).filter(Boolean);
          if (f.auto && detailFor(keyOf(f.auto))) out.auto = keyOf(f.auto);
          return out;
        }) };
      } },
    checklist: { label: 'Checklist', hint: 'Things to tick off',
      make: function () { return { answers: 'box', columns: 1, items: ['First thing to check'] }; },
      clean: function (b) { return { answers: pick(b.answers, ['box', 'yesno'], 'box'), columns: int(b.columns, 1, 2, 1),
        items: list(b.items, MAX.items).map(function (x) { return oneLine(x, MAX.line); }).filter(Boolean) }; } },
    table: { label: 'Table', hint: 'Materials, picks, prices, hours',
      make: function () { return { columns: [{ label: 'Item', kind: 'text' }, { label: 'Quantity', kind: 'qty' }], rows: [], blankRows: 6, total: false }; },
      clean: function (b) {
        var cols = list(b.columns, MAX.cols).map(function (c) { c = c || {}; return { label: oneLine(c.label, MAX.label), kind: pick(c.kind, vals(COLUMN_KINDS), 'text') }; });
        if (!cols.length) cols = [{ label: 'Item', kind: 'text' }];
        // Firestore refuses a list inside a list, so a row is { c: [...] }.
        return { columns: cols, total: b.total === true, blankRows: int(b.blankRows, 0, 30, 6), rows: list(b.rows, MAX.rows).map(function (r) { return { c: cleanRow(r, cols.length) }; }) };
      } },
    note: { label: 'Note box', hint: 'A shaded box that stands out',
      make: function () { return { text: '' }; },
      clean: function (b) { return { text: str(b.text, MAX.text) }; } },
    photos: { label: 'Photos', hint: 'Add pictures when you fill it in',
      make: function () { return { slots: 4, columns: 2 }; },
      clean: function (b) { return { slots: int(b.slots, 1, MAX.slots, 4), columns: int(b.columns, 1, 3, 2) }; } },
    signatures: { label: 'Signature lines', hint: 'Lines to sign on paper. For signing on a phone, use PDF Templates.',
      make: function () { return { labels: ['Customer', 'Company'] }; },
      clean: function (b) { return { labels: list(b.labels, MAX.sigs).map(function (x) { return oneLine(x, MAX.label); }).filter(Boolean) }; } },
    divider: { label: 'Line', hint: 'A thin line across the page', make: function () { return {}; }, clean: function () { return {}; } },
    pagebreak: { label: 'New page', hint: 'Start the next part on a new page', make: function () { return {}; }, clean: function () { return {}; } }
  };
  var BLOCK_ORDER = ['heading', 'text', 'fields', 'checklist', 'table', 'note', 'photos', 'signatures', 'divider', 'pagebreak'];

  function cleanRow(r, n) {
    var cells = r && Array.isArray(r.c) ? r.c : (Array.isArray(r) ? r : []);
    var out = [];
    for (var i = 0; i < n; i++) out.push(oneLine(cells[i], MAX.line));
    return out;
  }
  function newBlock(type) {
    if (!BLOCKS[type]) return null;
    return Object.assign({ id: newId('b'), type: type }, BLOCKS[type].clean(BLOCKS[type].make()));
  }
  function sanitizeTemplate(t) {
    t = t && typeof t === 'object' ? t : {};
    var seen = {};
    return {
      v: VERSION, kind: 'template',
      name: oneLine(t.name, MAX.name).trim(), category: oneLine(t.category, 40).trim(), desc: oneLine(t.desc, MAX.desc).trim(),
      basedOn: oneLine(t.basedOn, 60), status: t.status === 'archived' ? 'archived' : 'active',
      look: sanitizeLook(t.look),
      blocks: list(t.blocks, MAX.blocks).filter(function (b) { return b && Object.prototype.hasOwnProperty.call(BLOCKS, b.type); }).map(function (b) {
        var id = safeId(b.id, 'b');
        if (seen[id]) id = newId('b');
        seen[id] = 1;
        return Object.assign({ id: id, type: b.type }, BLOCKS[b.type].clean(b));
      })
    };
  }
  /** A new, unsaved template from a ready-made format or a saved one: fresh ids, so the original is never touched. */
  function copyOf(t, over) {
    var c = sanitizeTemplate(JSON.parse(JSON.stringify(t || {})));
    c.blocks.forEach(function (b) {
      b.id = newId('b');
      if (b.type === 'fields') b.items.forEach(function (f) { f.id = newId('f'); });
    });
    c.status = 'active';
    return Object.assign(c, over || {});
  }

  // ── Reading a template ───────────────────────────────────────────
  var TOKEN = /\{\{\s*([^{}\n]{1,80}?)\s*\}\}/g;
  function eachText(t, fn) {
    (t.blocks || []).forEach(function (b) {
      if (b.type === 'heading' || b.type === 'text' || b.type === 'note') fn(b.text, b);
      if (b.type === 'checklist') b.items.forEach(function (x) { fn(x, b); });
      if (b.type === 'signatures') b.labels.forEach(function (x) { fn(x, b); });
      if (b.type === 'table') { b.columns.forEach(function (c) { fn(c.label, b); }); b.rows.forEach(function (r) { r.c.forEach(function (x) { fn(x, b); }); }); }
      if (b.type === 'fields') b.items.forEach(function (f) { fn(f.label, b); (f.options || []).forEach(function (x) { fn(x, b); }); });
    });
  }
  function fieldsOf(t) {
    var out = [];
    (t.blocks || []).forEach(function (b) { if (b.type === 'fields') b.items.forEach(function (f) { out.push(f); }); });
    return out;
  }
  function tokensOf(t) {
    var seen = {}, out = [];
    eachText(t, function (s) {
      String(s || '').replace(TOKEN, function (m, k) { k = keyOf(k); if (k && !seen[k]) { seen[k] = 1; out.push(k); } return m; });
    });
    return out;
  }
  /** Customer and page details this template prints: asked for (already filled in) at the top of the fill form. */
  function detailsUsed(t) {
    var want = {};
    tokensOf(t).forEach(function (k) { want[k] = 1; });
    fieldsOf(t).forEach(function (f) { if (f.auto) want[f.auto] = 1; });
    var named = {};
    fieldsOf(t).forEach(function (f) { if (f.auto) named[f.auto] = 1; });
    // A box that is itself filled from the record is edited in its own box, not twice.
    return DETAILS.filter(function (d) { return want[d.key] && !named[d.key] && d.from !== 'company'; });
  }
  /** The starting answers for one customer. */
  function startAnswers(t, details) {
    var a = { details: {}, fields: {}, checks: {}, tables: {}, photos: {} };
    DETAILS.forEach(function (d) { a.details[d.key] = (details && details[d.key]) || ''; });
    fieldsOf(t).forEach(function (f) { if (f.auto && a.details[f.auto]) a.fields[f.id] = a.details[f.auto]; });
    (t.blocks || []).forEach(function (b) { if (b.type === 'table') a.tables[b.id] = b.rows.map(function (r) { return r.c.slice(); }); });
    return a;
  }
  function answerText(f, v) {
    if (f.kind === 'check') return v === true ? 'Yes' : '';
    if (f.kind === 'money') return moneyText(v);
    if (f.kind === 'date') return dateText(v);
    return String(v == null ? '' : v).trim();
  }
  function lookupFor(t, answers) {
    var map = {};
    var d = (answers && answers.details) || {};
    DETAILS.forEach(function (x) { map[x.key] = { value: String(d[x.key] == null ? '' : d[x.key]).trim(), label: x.label }; });
    var typed = (answers && answers.fields) || {};
    fieldsOf(t).forEach(function (f) {
      var k = keyOf(f.label);
      if (k && !detailFor(k)) map[k] = { value: answerText(f, typed[f.id]), label: f.label };
      // A box filled from the record speaks for that detail everywhere on the
      // page, cleared or retyped included.
      if (f.auto && Object.prototype.hasOwnProperty.call(typed, f.id)) map[f.auto].value = answerText(f, typed[f.id]);
    });
    return map;
  }

  // ── Problems ─────────────────────────────────────────────────────
  // Paper that needs the state cancellation forms, or a retired instrument.
  var CONTRACT_NAME = /\b(agreements?|contracts?|proposals?|estimates?|quotes?|change orders?|(work|repair|service)?\s*authori[sz]ations?|lien|waivers?|notice of cancell?ation)\b/i;
  var CONTRACT_BODY = /\b(agrees? to pay|agree to the (terms|price|work)|contract (price|total)|total price|right to cancel|authori[sz]es? (the )?(company|contractor|work)|legally binding|terms and conditions)\b/i;
  var RETIRED = /\b(assignment of benefits|direction to pay|assign(s|ing)? (the |my |all )?(insurance )?(benefits|proceeds))\b/i;
  function readsLikeContract(t) {
    var signs = (t.blocks || []).some(function (b) { return b.type === 'signatures' && b.labels.length; });
    var body = [], heads = [t.name || ''];
    eachText(t, function (s, b) { body.push(s); if (b.type === 'heading') heads.push(s); });
    if (RETIRED.test(heads.concat(body).join('\n'))) return 'retired';
    if (signs && (CONTRACT_NAME.test(heads.join('\n')) || CONTRACT_BODY.test(body.join('\n')))) return 'contract';
    return '';
  }
  /**
   * What is wrong with a template (answers left out) or with one filled copy.
   * level 'stop' keeps a copy from being printed or filed; 'fix' is worth a look.
   * claimScan: NBDClaimWording.scanText, when the page loaded it.
   */
  function findProblems(t, answers, opts) {
    var out = [];
    var add = function (level, code, message, where) { out.push({ level: level, code: code, message: message, where: where || '' }); };
    if (!t.name) add('stop', 'name', 'Give the template a name.');
    if (!(t.blocks || []).length) add('stop', 'empty', 'Add at least one block.');
    var why = readsLikeContract(t);
    if (why === 'contract') add('stop', 'contract', 'This reads like something the customer signs to hire you. Contracts need the state cancellation forms, so use Roofing Contract or PDF Templates for this one, or take out the signature lines.');
    if (why === 'retired') add('stop', 'retired', 'Assignment of benefits and direction-to-pay wording can’t be used. Take that part out.');

    // A ready-made format marks the part only the company can write. It never prints as it came.
    eachText(t, function (s) { if (/^\s*write here:/im.test(s) && !out.some(function (p) { return p.code === 'write'; })) add('stop', 'write', 'One part still says “Write here”. Put your own words there first.'); });

    var labels = {}, map = lookupFor(t, answers || {});
    fieldsOf(t).forEach(function (f) {
      var k = keyOf(f.label);
      if (!k) { add('stop', 'label', 'One of the fill-in boxes has no name.', f.id); return; }
      if (labels[k]) add('fix', 'dup', 'Two boxes are both called “' + f.label + '”. Rename one so {{' + f.label + '}} is clear.', f.id);
      labels[k] = 1;
      if (f.kind === 'choice' && f.options.length < 2) add('fix', 'options', '“' + f.label + '” needs at least two choices.', f.id);
    });
    tokensOf(t).forEach(function (k) {
      if (!map[k]) { add('stop', 'token', '{{' + k + '}} doesn’t match any detail or box. Fix the spelling or add the box.'); return; }
      if (answers && !map[k].value) add('fix', 'blank', map[k].label + ' is empty, so it prints as a blank line.');
    });
    if (answers) {
      fieldsOf(t).forEach(function (f) {
        if (f.required && f.kind !== 'check' && !answerText(f, (answers.fields || {})[f.id])) add('stop', 'required', 'Fill in “' + f.label + '”.', f.id);
      });
    }
    var scan = opts && opts.claimScan;
    if (typeof scan === 'function') {
      var words = [t.name || ''];
      eachText(t, function (s) { words.push(s); });
      if (answers) {
        Object.keys(answers.fields || {}).forEach(function (k) { if (typeof answers.fields[k] === 'string') words.push(answers.fields[k]); });
        Object.keys(answers.tables || {}).forEach(function (k) { (answers.tables[k] || []).forEach(function (r) { r.forEach(function (x) { words.push(x); }); }); });
        Object.keys(answers.photos || {}).forEach(function (k) { (answers.photos[k] || []).forEach(function (p) { words.push(p && p.caption); }); });
      }
      var told = {};
      words.filter(Boolean).forEach(function (w) {
        (scan(String(w)) || []).forEach(function (hit) {
          var line = String((hit && hit.sentence) || '').trim();
          if (told[line]) return;
          told[line] = 1;
          add('stop', 'claim', 'Insurance wording a contractor can’t use in Ohio or Kentucky: “' + line.slice(0, 160) + '”');
        });
      });
    }
    return out;
  }

  // ── Rendering ────────────────────────────────────────────────────
  var HEX = /^#[0-9a-f]{6}$/i;
  function colorsOf(brand, look) {
    var c = (brand && brand.colors) || {};
    var hex = function (v, d) { return HEX.test(String(v || '')) ? v : d; };
    var out = { navy: hex(c.primary, '#1A3057'), deep: hex(c.secondary, '#12223D'), accent: hex(c.accent, '#BD5728'),
      grey: hex(c.grey, '#4C4C4D'), ink: hex(c.ink, '#14181F'), rule: hex(c.rule, '#DFE2E7'), wash: hex(c.wash, '#F6F7F8') };
    if (look.ink === 'saver') out = { navy: '#000000', deep: '#000000', accent: '#000000', grey: '#333333', ink: '#000000', rule: '#8A8A8A', wash: '#FFFFFF' };
    return out;
  }
  // A font name from the brand, with the fallback stack documents always carry.
  function font(name, dflt) {
    var n = /^[A-Za-z0-9 ]{2,40}$/.test(String(name || '')) ? name : dflt;
    return "'" + n + "','Segoe UI',Helvetica,Arial,sans-serif";
  }
  function css(look, brand) {
    var k = colorsOf(brand, look), f = (brand && brand.fonts) || {};
    var FD = font(f.docDisplay, 'Montserrat'), FB = font(f.docBody, 'Lato');
    var px = { small: 12.5, normal: 14, large: 17 }[look.size];
    var gap = { tight: 14, normal: 22, roomy: 32 }[look.spacing];
    var cell = { tight: 5, normal: 8, roomy: 11 }[look.spacing];
    var saver = look.ink === 'saver';
    return [
      '@media print{@page{size:letter;margin:.5in}.tb-page{padding:0!important}}',
      '*{box-sizing:border-box}',
      'body{margin:0;background:#fff;color:' + k.ink + ';font:' + px + 'px/1.55 ' + FB + ';-webkit-print-color-adjust:exact;print-color-adjust:exact}',
      '.tb-page{max-width:8.5in;margin:0 auto;padding:36px 44px}',
      'p{margin:0 0 .7em}ul,ol{margin:0 0 .8em;padding-left:1.5em}li{margin:.2em 0}',
      '.tb-b{margin:0 0 ' + gap + 'px}',
      '.tb-top{margin-bottom:' + gap + 'px}',
      '.tb-logo{display:block;width:150px;max-height:110px;object-fit:contain;object-position:left center}',
      '.tb-co{font:800 ' + (px + 6) + 'px/1.15 ' + FD + ';color:' + k.navy + '}',
      '.tb-tag{font-style:italic;color:' + k.grey + ';font-size:.88em}',
      '.tb-contact{font-size:.86em;line-height:1.65;color:' + k.grey + ';overflow-wrap:anywhere}',
      '.h-letterhead{display:flex;justify-content:space-between;align-items:center;gap:20px;padding-bottom:14px;border-bottom:3px solid ' + k.accent + '}.h-letterhead .tb-contact{text-align:right}',
      saver
        ? '.h-band{display:flex;justify-content:space-between;align-items:center;gap:20px;padding:14px 0;border-top:3px solid #000;border-bottom:3px solid #000}.h-band .tb-contact{text-align:right}'
        : '.h-band{display:flex;justify-content:space-between;align-items:center;gap:20px;padding:20px 24px;background:' + k.navy + ';border-bottom:6px solid ' + k.accent + ';border-radius:4px}.h-band .tb-co,.h-band .tb-tag,.h-band .tb-contact{color:#fff}.h-band .tb-contact{text-align:right}.h-band .tb-logo{background:#fff;border-radius:6px;padding:6px 10px}',
      '.h-center{text-align:center;padding-bottom:14px;border-bottom:1px solid ' + k.rule + '}.h-center .tb-logo{margin:0 auto 8px;object-position:center}',
      '.h-plain{display:flex;justify-content:space-between;align-items:baseline;gap:20px;flex-wrap:wrap;padding-bottom:8px;border-bottom:2px solid ' + k.navy + '}',
      '.tb-title{display:flex;justify-content:space-between;align-items:baseline;gap:18px;flex-wrap:wrap;margin:18px 0 ' + gap + 'px}',
      '.tb-title h1{margin:0;font:800 1.75em/1.15 ' + FD + ';color:' + k.navy + '}.tb-title div{color:' + k.grey + ';white-space:nowrap}',
      'h2{margin:0 0 -' + Math.round(gap * 0.45) + 'px;font:700 1.12em/1.3 ' + FD + ';color:' + k.navy + ';break-after:avoid}',
      '.hs-line h2{padding-bottom:7px;position:relative}.hs-line h2:after{content:"";position:absolute;left:0;bottom:0;width:34px;height:3px;background:' + k.accent + '}',
      '.hs-number h2 i{font-style:normal;font-weight:800;color:' + k.accent + ';margin-right:10px}',
      saver ? '.hs-bar h2{border:2px solid #000;padding:5px 10px}' : '.hs-bar h2{background:' + k.navy + ';color:#fff;padding:7px 12px;border-radius:3px}',
      '.tb-fields,.tb-checks{display:grid;grid-template-columns:minmax(0,1fr);gap:0 28px}.tb-fields{row-gap:' + (cell + 6) + 'px}.tb-c2{grid-template-columns:minmax(0,1fr) minmax(0,1fr)}.tb-c2>.tb-wide{grid-column:span 2}',
      '.tb-f{break-inside:avoid;min-width:0}.tb-f b{display:block;font:600 .8em/1.4 ' + FD + ';color:' + k.grey + '}',
      '.tb-v{min-height:1.75em;padding-bottom:3px;border-bottom:1px solid ' + (saver ? '#000' : '#A9B1BE') + ';overflow-wrap:anywhere}.tb-long{min-height:4.4em}',
      '.tb-pick{display:flex;flex-wrap:wrap;gap:4px 18px;padding-top:3px}',
      '.bx{display:inline-block;width:1.05em;height:1.05em;border:1.5px solid ' + k.navy + ';border-radius:2px;vertical-align:-.16em;margin-right:.5em;position:relative;flex:none}',
      '.bx.on:after{content:"";position:absolute;left:28%;top:2%;width:30%;height:62%;border:solid ' + k.accent + ';border-width:0 2.5px 2.5px 0;transform:rotate(42deg)}',
      '.tb-ck{display:flex;align-items:flex-start;gap:2px;padding:' + cell + 'px 0;border-bottom:1px solid ' + k.rule + ';break-inside:avoid;min-width:0}.tb-ck>span:last-of-type{flex:1;min-width:0}.tb-ck .bx{margin-top:.24em;vertical-align:top}.tb-ck em{font-style:normal;white-space:nowrap;margin-left:14px}',
      'table{width:100%;border-collapse:collapse}thead{display:table-header-group}tr{break-inside:avoid}',
      'th{text-align:left;font:700 .82em/1.3 ' + FD + ';padding:' + cell + 'px 10px;' + (saver ? 'border-bottom:2px solid #000;color:#000' : 'background:' + k.navy + ';color:#fff') + '}',
      'td{padding:' + cell + 'px 10px;border-bottom:1px solid ' + k.rule + ';height:' + (cell * 2 + 20) + 'px;vertical-align:top;overflow-wrap:anywhere}' + (saver ? 'td+td,th+th{border-left:1px solid #8A8A8A}' : 'tbody tr:nth-child(even) td{background:' + k.wash + '}'),
      '.r{text-align:right;font-variant-numeric:tabular-nums}',
      '.tb-total{display:flex;justify-content:space-between;margin-top:8px;padding:10px 14px;font:700 1em/1.3 ' + FD + ';' + (saver ? 'border:2px solid #000' : 'background:' + k.deep + ';color:#fff;border-radius:3px') + '}',
      '.tb-note{background:' + k.wash + ';border:1px solid ' + (saver ? '#000' : k.rule) + ';border-radius:5px;padding:14px 18px;break-inside:avoid}.tb-note>:last-child{margin-bottom:0}',
      '.tb-photos{display:grid;gap:14px;grid-template-columns:minmax(0,1fr)}.tb-p2{grid-template-columns:repeat(2,minmax(0,1fr))}.tb-p3{grid-template-columns:repeat(3,minmax(0,1fr))}.tb-ph{break-inside:avoid;min-width:0}.tb-ph img{display:block;max-width:100%;height:auto;max-height:3.3in;border-radius:4px}.tb-one .tb-ph img{max-height:6in}.tb-ph div{font-size:.86em;color:' + k.grey + ';margin-top:5px}',
      '.tb-ph s{display:flex;align-items:center;justify-content:center;text-decoration:none;height:150px;border:1.5px dashed ' + (saver ? '#000' : k.grey) + ';border-radius:4px;color:' + k.grey + ';font-size:.86em}',
      '.tb-sigs{display:grid;grid-template-columns:minmax(0,1fr) 150px;gap:0 26px;break-inside:avoid;padding-top:12px}.tb-sigs span{border-top:1.5px solid ' + k.navy + ';padding-top:4px;margin-top:38px;font-size:.84em;color:' + k.grey + '}',
      'hr{border:0;border-top:1px solid ' + k.rule + ';margin:0 0 ' + gap + 'px}.tb-brk{break-after:page;height:0}',
      '.tb-blank{display:inline-block;min-width:9em;border-bottom:1px solid ' + k.ink + '}',
      '.tb-tok{background:' + (saver ? '#eee' : k.wash) + ';border:1px dashed ' + k.grey + ';border-radius:3px;padding:0 .35em}',
      '.tb-badges{display:flex;justify-content:center;flex-wrap:wrap;gap:12px;margin:' + gap + 'px 0 0}.tb-badge{border:1px solid ' + k.rule + ';border-radius:5px;padding:7px 12px;text-align:center;font:600 .78em/1.4 ' + FD + ';color:' + k.navy + '}.tb-badge img{display:block;height:50px;width:auto;margin:0 auto 4px}',
      '.tb-foot{margin-top:' + (gap + 8) + 'px;padding-top:9px;border-top:' + (saver ? '1px solid #000' : '2px solid ' + k.accent) + ';display:flex;justify-content:space-between;gap:16px;flex-wrap:wrap;font-size:.8em;color:' + k.grey + '}',
      // A narrow page is one column; paper, and a PDF made on a phone, keep two. Measured on the page
      // itself, because that PDF is letter wide on a phone's screen.
      '@media screen{.tb-sheet{container-type:inline-size}}',
      '@container (max-width:560px){.tb-page{padding:20px 16px}.tb-c2,.tb-checks,.tb-photos{grid-template-columns:minmax(0,1fr)!important}.tb-c2>.tb-wide{grid-column:auto}.tb-sigs{grid-template-columns:minmax(0,1fr) 96px;gap:0 14px}.h-letterhead,.h-band{gap:12px}.tb-logo{width:112px}td,th{padding-left:6px;padding-right:6px}}'
    ].join('\n');
  }

  // o.photoOk(address): lets a server render take photos from the company's own storage as well as pictures already on the page.
  function render(template, o) {
    o = o || {};
    var t = sanitizeTemplate(template), look = t.look, brand = o.brand || {}, a = o.answers || null;
    var editing = !a && !o.blank;                       // the builder's own preview: details show as tags
    var map = lookupFor(t, a || {});
    var contact = brand.contact || {}, co = String(brand.legalName || brand.displayName || '').trim();
    if (editing || o.blank) {
      // Company details are known before any customer is picked.
      map['company name'].value = co;
      map['company phone'].value = String(contact.phone || '');
      map['company email'].value = String(contact.email || '');
      map['company website'].value = String(contact.website || '');
    }
    var BLANK = '<span class="tb-blank">&nbsp;</span>';
    function filled(k) {
      var m = map[keyOf(k)];
      if (m && m.value) return esc(m.value).replace(/\n/g, '<br>');
      if (editing) return '<span class="tb-tok">' + esc(m ? m.label : k) + '</span>';
      return BLANK;
    }
    // Escape first, then **bold**, then put the values back: a value can never
    // carry markup, a bold mark or another {{detail}}.
    function inline(s) {
      var held = [];
      var marked = String(s || '').replace(/\u0001/g, '').replace(TOKEN, function (m, k) { held.push(filled(k)); return '\u0001' + (held.length - 1) + '\u0001'; });
      return esc(marked).replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>').replace(/\u0001(\d+)\u0001/g, function (m, i) { return held[+i]; });
    }
    function rich(s) {
      var out = [], para = [], kind = '', items = [];
      var flushP = function () { if (para.length) out.push('<p>' + para.join('<br>') + '</p>'); para = []; };
      var flushL = function () { if (items.length) out.push('<' + kind + '><li>' + items.join('</li><li>') + '</li></' + kind + '>'); items = []; kind = ''; };
      String(s || '').split('\n').forEach(function (ln) {
        var b = /^\s*[-•]\s+(.*)$/.exec(ln), n = /^\s*\d{1,2}[.)]\s+(.*)$/.exec(ln);
        if (b || n) {
          var want = b ? 'ul' : 'ol';
          flushP();
          if (kind && kind !== want) flushL();
          kind = want; items.push(inline((b || n)[1]));
        } else if (!ln.trim()) { flushP(); flushL(); } else { flushL(); para.push(inline(ln)); }
      });
      flushP(); flushL();
      return out.join('');
    }
    var box = function (on) { return '<span class="bx' + (on ? ' on' : '') + '"></span>'; };
    var sec = 0;
    var draw = {
      heading: function (b) { sec++; return '<h2>' + (look.headings === 'number' ? '<i>' + sec + '</i>' : '') + inline(b.text) + '</h2>'; },
      text: function (b) { return rich(b.text); },
      note: function (b) { return '<div class="tb-note">' + (rich(b.text) || (editing ? '<p>&nbsp;</p>' : '')) + '</div>'; },
      fields: function (b) {
        return '<div class="tb-fields' + (b.columns === 2 ? ' tb-c2' : '') + '">' + b.items.map(function (f) {
          var v = a ? (a.fields || {})[f.id] : undefined, text = answerText(f, v), inner;
          if (f.kind === 'check') return '<div class="tb-f">' + box(v === true) + inline(f.label) + '</div>';
          // Handed out blank, a pick-one box prints every choice to mark by hand.
          if (f.kind === 'choice' && !text && f.options.length) inner = '<div class="tb-pick">' + f.options.map(function (x) { return '<span>' + box(false) + esc(x) + '</span>'; }).join('') + '</div>';
          else inner = '<div class="tb-v' + (f.kind === 'long' ? ' tb-long' : '') + '">' + (text ? esc(text).replace(/\n/g, '<br>') : '&nbsp;') + '</div>';
          var wide = f.kind === 'long' || (f.kind === 'choice' && f.options.join('').length > 24);
          return '<div class="tb-f' + (wide ? ' tb-wide' : '') + '"><b>' + inline(f.label) + '</b>' + inner + '</div>';
        }).join('') + '</div>';
      },
      checklist: function (b) {
        var marks = (a && (a.checks || {})[b.id]) || {};
        return '<div class="tb-checks' + (b.columns === 2 ? ' tb-c2' : '') + '">' + b.items.map(function (x, i) {
          return b.answers === 'yesno'
            ? '<div class="tb-ck"><span>' + inline(x) + '</span><em>' + box(marks[i] === 'yes') + 'Yes</em><em>' + box(marks[i] === 'no') + 'No</em></div>'
            : '<div class="tb-ck">' + box(marks[i] === true) + '<span>' + inline(x) + '</span></div>';
        }).join('') + '</div>';
      },
      table: function (b) {
        var rows = a ? ((a.tables || {})[b.id] || []).map(function (r) { return cleanRow(r, b.columns.length); }) : b.rows.map(function (r) { return r.c; });
        var used = rows.filter(function (r) { return r.some(function (x) { return String(x).trim(); }); });
        var show = used.slice();
        // A filled copy prints its rows; an empty or hand-out copy prints lines to write on.
        if (!a || !used.length) while (show.length < used.length + b.blankRows && show.length < MAX.rows) show.push(cleanRow([], b.columns.length));
        var right = function (c) { return c.kind === 'text' ? '' : ' class="r"'; };
        var html = '<table><thead><tr>' + b.columns.map(function (c) { return '<th' + right(c) + '>' + inline(c.label) + '</th>'; }).join('') + '</tr></thead><tbody>'
          + show.map(function (r) { return '<tr>' + b.columns.map(function (c, i) { return '<td' + right(c) + '>' + (c.kind === 'money' ? esc(moneyText(r[i])) : inline(r[i])) + '</td>'; }).join('') + '</tr>'; }).join('')
          + '</tbody></table>';
        if (b.total) {
          var t2 = tableTotal(b, used);
          html += '<div class="tb-total"><span>Total</span><span>' + (t2 == null ? '' : moneyFromCents(t2)) + '</span></div>';
        }
        return html;
      },
      photos: function (b) {
        var pics = ((a && (a.photos || {})[b.id]) || []).filter(function (p) { return p && (/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(String(p.src || '')) || (typeof o.photoOk === 'function' && o.photoOk(String(p.src || '')) === true)); }).slice(0, MAX.slots);
        var cells = pics.map(function (p) { return '<div class="tb-ph"><img src="' + esc(p.src) + '" alt="' + esc(oneLine(p.caption, MAX.line) || 'Photo') + '">' + (p.caption ? '<div>' + esc(oneLine(p.caption, MAX.line)) + '</div>' : '') + '</div>'; });
        if (!cells.length) { if (a) return ''; for (var i = 0; i < b.slots; i++) cells.push('<div class="tb-ph"><s>Photo</s></div>'); }
        return '<div class="tb-photos' + [' tb-one', ' tb-p2', ' tb-p3'][b.columns - 1] + '">' + cells.join('') + '</div>';
      },
      signatures: function (b) { return b.labels.length ? '<div class="tb-sigs">' + b.labels.map(function (x) { return '<span>' + inline(x) + '</span><span>Date</span>'; }).join('') + '</div>' : ''; },
      divider: function () { return '<hr>'; },
      pagebreak: function () { return '<div class="tb-brk"></div>'; }
    };
    var lines = [contact.phone, contact.email, contact.website].map(function (x) { return String(x || '').trim(); }).filter(Boolean);
    // Only a picture the page already holds, or an https address: never script or a relative path.
    var logo = /^(data:image\/(png|jpeg|webp|gif);base64,|https:\/\/)/.test(String(o.logoSrc || '')) ? o.logoSrc : '';
    var mark = (look.header !== 'plain' && logo) ? '<img class="tb-logo" src="' + esc(logo) + '" alt="' + esc(co) + '">' : '<div class="tb-co">' + esc(co) + '</div>';
    var tag = look.showTagline && brand.tagline ? '<div class="tb-tag">' + esc(brand.tagline) + '</div>' : '';
    // Plain divs on purpose: Download PDF draws the page inside the CRM, whose own rules for header,
    // section and footer squashed the letterhead and pushed the words in (2026-12-27).
    var top = '<div class="tb-top h-' + look.header + '"><div>' + mark + tag + '</div><div class="tb-contact">' + lines.map(esc).join(look.header === 'letterhead' || look.header === 'band' ? '<br>' : ' &nbsp;·&nbsp; ') + '</div></div>';
    var today = look.showDate ? '<div>' + ((map.today && map.today.value) ? esc(map.today.value) : (o.blank ? BLANK : (editing ? '<span class="tb-tok">Today</span>' : ''))) + '</div>' : '';
    var body = t.blocks.map(function (b) {
      var h = draw[b.type](b);
      return (b.type === 'divider' || b.type === 'pagebreak' || !h) ? h : '<div class="tb-b" data-b="' + esc(b.id) + '">' + h + '</div>';
    }).join('');
    var badges = '';
    if (look.showBadges && Array.isArray(brand.affiliates)) {
      badges = brand.affiliates.map(function (x) {
        var name = x && x.name ? String(x.name) : '';
        if (!name) return '';
        var art = (o.badgeArt && x.badge && o.badgeArt[x.badge]) || null;
        var src = art && /^data:image\//.test(String(art.dataUri || '')) ? '<img src="' + esc(art.dataUri) + '" alt="' + esc(x.alt || name) + '">' : esc(name);
        return '<div class="tb-badge">' + src + (x.number ? '<div>' + esc(x.number) + '</div>' : '') + '</div>';
      }).join('');
      if (badges) badges = '<div class="tb-badges">' + badges + '</div>';
    }
    var foot = look.showFooter ? '<div class="tb-foot"><strong>' + esc(co) + '</strong><span>' + lines.map(esc).join(' &nbsp;·&nbsp; ') + '</span></div>' : '';
    return '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + esc(t.name || 'Template') + (co ? ' | ' + esc(co) : '') + '</title>'
      + '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Montserrat:wght@600;700;800&family=Lato:ital,wght@0,400;0,700;1,400&display=swap">'
      + '<style>' + css(look, brand) + '</style></head><body><div class="tb-sheet"><div class="tb-page hs-' + look.headings + '">'
      + top + '<div class="tb-title"><h1>' + esc(t.name) + '</h1>' + today + '</div>' + body + badges + foot + '</div></div></body></html>';
  }
  /** The last amount column added up, in cents. null when no row holds an amount. */
  function tableTotal(b, rows) {
    var col = -1;
    b.columns.forEach(function (c, i) { if (c.kind === 'money') col = i; });
    if (col === -1) return null;
    var sum = 0, any = false;
    rows.forEach(function (r) { var c = cents(r[col]); if (c != null) { sum += c; any = true; } });
    return any ? sum : null;
  }
  /**
   * The brand this company's pages may wear. window._brand() hands a company that
   * never saved a name (or whose profile could not be read) the platform owner's
   * full brand; printing that would put one company's name on another's page. Those
   * get a page with no name or logo instead. known: there is a real brand to print.
   */
  function pageBrand(o) {
    var b = (o && o.brand) || {}, name = String(b.legalName || b.displayName || '').trim();
    var borrowed = !o || !o.isPlatform && (!o.loaded || !b.legalName || b.legalName === o.platformName);
    return name && !borrowed ? { known: true, brand: b } : { known: false, brand: {} };
  }
  function byteLength(s) { return typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(String(s)).length : String(s).length; }
  /** A file name people can read: "Welcome letter - Sample Customer - 2027-01-08.pdf". */
  function fileName(template, customerName, ymd) {
    return [template, customerName, ymd].map(function (x) { return String(x || '').replace(/[^A-Za-z0-9 _-]+/g, ' ').replace(/\s+/g, ' ').trim(); }).filter(Boolean).join(' - ').slice(0, 140) + '.pdf';
  }

  return {
    VERSION: VERSION, MAX: MAX, MAX_HTML_BYTES: MAX_HTML_BYTES,
    LOOK_OPTIONS: LOOK_OPTIONS, LOOK_SWITCHES: LOOK_SWITCHES, READY_LOOKS: READY_LOOKS, DEFAULT_LOOK: DEFAULT_LOOK,
    DETAILS: DETAILS, FIELD_KINDS: FIELD_KINDS, COLUMN_KINDS: COLUMN_KINDS, BLOCKS: BLOCKS, BLOCK_ORDER: BLOCK_ORDER,
    keyOf: keyOf, cents: cents, moneyText: moneyText, moneyFromCents: moneyFromCents, dateText: dateText,
    sanitizeLook: sanitizeLook, sanitizeTemplate: sanitizeTemplate, newBlock: newBlock, newId: newId, copyOf: copyOf,
    fieldsOf: fieldsOf, tokensOf: tokensOf, detailsUsed: detailsUsed, buildDetails: buildDetails, startAnswers: startAnswers,
    readsLikeContract: readsLikeContract, findProblems: findProblems, tableTotal: tableTotal,
    render: render, pageBrand: pageBrand, byteLength: byteLength, fileName: fileName
  };
});

/**
 * template-builder-import.js — a Word file (.docx) becomes an editable template
 * (2026-12-22, J-055). Used by template-builder-ui.js.
 *
 * A .docx is a zip of XML. This reads it in the browser with the platform's own
 * DecompressionStream: no library, and the file never leaves the device. What
 * comes back is ordinary template data that sanitizeTemplate still cleans, plus
 * plain-word notes on what did not carry over.
 *
 *   headings, paragraphs, bold, bullets, numbers   → headings and text
 *   ☐ lines and Word tick boxes                    → a checklist
 *   "Name: ______", form fields, content controls  → fill-in boxes
 *   "Signature ______"                             → signature lines
 *   [Customer Name], {{…}}, «merge fields»         → details from the record, or a fill-in box
 *   tables                                         → a table, or fill-in boxes when it is a form
 *   fonts, colours, pictures, headers and footers  → dropped, and said so: the look replaces them
 *
 * The XML reader is a small tag scanner, not a DOM: no entities beyond the five
 * XML names and numbers, no external anything. Sizes are capped as they unpack.
 *
 * window.NBDTemplateImport in the browser, module.exports in Node.
 */
(function (root, factory) {
  var core = typeof module === 'object' && module && module.exports ? require('./template-builder-core.js') : (root && root.NBDTemplateBuilder);
  var api = factory(core);
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  if (root) root.NBDTemplateImport = api;
})(typeof window !== 'undefined' ? window : null, function (B) {
  'use strict';

  var MAX_FILE = 15 * 1024 * 1024, MAX_PART = 12 * 1024 * 1024;
  function fail(message) { var e = new Error(message); e.plain = true; return e; }

  // ── Zip ──────────────────────────────────────────────────────────
  async function inflate(bytes) {
    var reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
    var parts = [], size = 0;
    for (;;) {
      var r = await reader.read();
      if (r.done) break;
      size += r.value.length;
      if (size > MAX_PART) { reader.cancel().catch(function () {}); throw fail('That file is too big to read. Try a shorter one.'); }
      parts.push(r.value);
    }
    var out = new Uint8Array(size), at = 0;
    parts.forEach(function (p) { out.set(p, at); at += p.length; });
    return out;
  }
  /** The named text parts of a zip. A part that is not there comes back as ''. */
  async function unzip(bytes, names) {
    var v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), end = -1;
    for (var i = bytes.length - 22; i >= 0 && i > bytes.length - 65558; i--) if (v.getUint32(i, true) === 0x06054b50) { end = i; break; }
    if (end < 0) throw fail('That isn’t a Word file this page can read. In Word, use Save As and pick .docx.');
    var count = v.getUint16(end + 10, true), at = v.getUint32(end + 16, true), out = {}, dec = new TextDecoder();
    names.forEach(function (n) { out[n] = ''; });
    out.names = [];
    for (var k = 0; k < count && at + 46 <= bytes.length && v.getUint32(at, true) === 0x02014b50; k++) {
      var method = v.getUint16(at + 10, true), size = v.getUint32(at + 20, true), nl = v.getUint16(at + 28, true), xl = v.getUint16(at + 30, true), cl = v.getUint16(at + 32, true), head = v.getUint32(at + 42, true);
      var name = dec.decode(bytes.subarray(at + 46, at + 46 + nl));
      out.names.push(name);
      if (names.indexOf(name) !== -1 && head + 30 <= bytes.length) {
        var from = head + 30 + v.getUint16(head + 26, true) + v.getUint16(head + 28, true), raw = bytes.subarray(from, from + size);
        if (method !== 0 && method !== 8) throw fail('That Word file is packed in a way this page can’t read. Open it in Word and save it again as .docx.');
        if (method === 0 && raw.length > MAX_PART) throw fail('That file is too big to read. Try a shorter one.');
        out[name] = dec.decode(method === 8 ? await inflate(raw) : raw);
      }
      at += 46 + nl + xl + cl;
    }
    return out;
  }

  // ── XML ──────────────────────────────────────────────────────────
  var ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
  function unesc(s) {
    return s.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|(amp|lt|gt|quot|apos));/gi, function (m, d, h, n) {
      if (n) return ENT[n.toLowerCase()];
      var c = d ? parseInt(d, 10) : parseInt(h, 16);
      return c > 0 && c <= 0x10ffff ? String.fromCodePoint(c) : '';
    });
  }
  // Namespace prefixes are dropped: w:p is p. Text outside t / instrText is layout whitespace.
  function parse(xml) {
    var top = { n: '#', a: {}, k: [], t: '' }, stack = [top];
    var re = /<(\/?)([\w.:-]+)((?:\s+[\w.:-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|<[?!][^>]*>|([^<]+)/g, m;
    while ((m = re.exec(xml))) {
      var cur = stack[stack.length - 1];
      if (m[5] != null) { cur.t += unesc(m[5]); continue; }
      if (!m[2]) continue;
      var name = m[2].replace(/^.*:/, '');
      if (m[1]) { if (stack.length > 1) stack.pop(); continue; }
      var node = { n: name, a: {}, k: [], t: '' };
      if (m[3]) m[3].replace(/([\w.:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g, function (x, k, d, s) { node.a[k.replace(/^.*:/, '')] = unesc(d != null ? d : s); return x; });
      cur.k.push(node);
      if (!m[4] && stack.length < 200) stack.push(node);
      else if (!m[4]) throw fail('That Word file is too tangled to read. Try copying it into a new document first.');
    }
    return top;
  }
  function kid(n, name) { for (var i = 0; n && i < n.k.length; i++) if (n.k[i].n === name) return n.k[i]; return null; }
  function path(n) { for (var i = 1; n && i < arguments.length; i++) n = kid(n, arguments[i]); return n; }
  function val(n) { return n ? (n.a.val == null ? '' : n.a.val) : null; }
  function find(n, name, out) { out = out || []; n.k.forEach(function (c) { if (c.n === name) out.push(c); find(c, name, out); }); return out; }
  function on(n) { var v = val(n); return v != null && v !== '0' && v !== 'false' && v !== 'none'; }

  // ── Word's own vocabulary ────────────────────────────────────────
  // Symbol fonts store a tick box as a letter in a private range.
  var BOX = /^[\s]*(?:[\u2610\u2611\u2612\u25A1\u25A2\u25FB\u25FD\u2751\u2752\u274F\u2750\uF06F\uF071\uF0A8\uF0FE]|\[\s?\])\s*/;
  function styleTable(xml) {
    var out = {};
    if (xml) find(parse(xml), 'style').forEach(function (s) {
      var id = s.a.styleId; if (!id) return;
      var p = kid(s, 'pPr');
      out[id] = { name: (val(kid(s, 'name')) || '').toLowerCase(), based: val(kid(s, 'basedOn')), level: val(path(p, 'outlineLvl')), num: val(path(p, 'numPr', 'numId')), lvl: val(path(p, 'numPr', 'ilvl')), bold: on(path(s, 'rPr', 'b')) };
    });
    return out;
  }
  function numberTable(xml) {
    var abs = {}, out = {};
    if (!xml) return out;
    var x = parse(xml);
    find(x, 'abstractNum').forEach(function (a) {
      var levels = {};
      find(a, 'lvl').forEach(function (l) { levels[l.a.ilvl || '0'] = { fmt: val(kid(l, 'numFmt')) || 'decimal', text: val(kid(l, 'lvlText')) || '', font: (path(l, 'rPr', 'rFonts') || { a: {} }).a.ascii || '' }; });
      abs[a.a.abstractNumId] = levels;
    });
    find(x, 'num').forEach(function (n) { if (n.a.numId) out[n.a.numId] = abs[val(kid(n, 'abstractNumId'))] || {}; });
    return out;
  }
  function styleChain(styles, id) { var out = []; for (var i = 0; id && styles[id] && i < 12; i++) { out.push(styles[id]); id = styles[id].based; } return out; }
  function firstOf(chain, k) { for (var i = 0; i < chain.length; i++) if (chain[i][k] != null && chain[i][k] !== '') return chain[i][k]; return null; }

  // A box Word already knows about travels through the text as \u0001n\u0001.
  var MARK = /\u0001(\d+)\u0001/;
  function reader(ctx) {
    function control(sdt) {
      var pr = kid(sdt, 'sdtPr') || { k: [], a: {} }, name = val(kid(pr, 'alias')) || val(kid(pr, 'tag')) || '';
      if (kid(pr, 'checkbox')) return '\u2610 ';
      var drop = kid(pr, 'dropDownList') || kid(pr, 'comboBox');
      if (drop) return mark({ label: name, kind: 'choice', options: find(drop, 'listItem').map(function (i) { return i.a.displayText || i.a.value || ''; }).filter(function (x) { return x && !/^choose/i.test(x); }) });
      if (kid(pr, 'date')) return mark({ label: name, kind: 'date' });
      if (kid(pr, 'picture')) { ctx.pictures++; return ''; }
      if (kid(pr, 'text') || kid(pr, 'showingPlcHdr')) return mark({ label: name, kind: 'text' });
      return null;
    }
    function mark(f) { ctx.marks.push(f); return '\u0001' + (ctx.marks.length - 1) + '\u0001'; }
    // Runs → text with ** around bold. Fields (fldChar begin…end) print their result, unless they are form or merge fields.
    function runs(p) {
      var out = [], field = null;
      var put = function (s, bold) { if (field) { if (field.show) field.text += s; return; } if (s) out.push([s, bold]); };
      (function walk(n) {
        n.k.forEach(function (c) {
          if (c.n === 'del' || c.n === 'moveFrom' || c.n === 'pPr' || c.n === 'rPr') return;   // tracked deletions stay deleted
          if (c.n === 'sdt') { var s = control(c); if (s == null) { if (kid(c, 'sdtContent')) walk(kid(c, 'sdtContent')); } else put(s, false); return; }
          if (c.n === 'fldSimple') { var f = merge(c.a.instr); if (f) put(f, false); else walk(c); return; }
          if (c.n === 'r') {
            var pr = kid(c, 'rPr'), bold = on(kid(pr || { k: [] }, 'b')) && !on(kid(pr, 'vanish'));
            if (pr && on(kid(pr, 'vanish'))) return;
            var blankLine = pr && on(kid(pr, 'u'));
            c.k.forEach(function (x) {
              if (x.n === 't') put(blankLine && /^[\s\u00a0]{3,}$/.test(x.t) ? '_____' : x.t, bold);
              else if (x.n === 'tab') put(blankLine ? '_____' : '\t', bold);
              else if (x.n === 'br') { if (x.a.type === 'page') put('\u0002', false); else put('\n', false); }
              else if (x.n === 'cr') put('\n', false);
              else if (x.n === 'noBreakHyphen') put('-', bold);
              else if (x.n === 'sym') put(String.fromCharCode(parseInt(x.a.char || '20', 16) | (x.a.char && x.a.char.length < 4 ? 0xF000 : 0)), bold);
              else if (x.n === 'drawing' || x.n === 'pict' || x.n === 'object' || x.n === 'AlternateContent') { var words = find(x, 'txbxContent')[0]; if (words) ctx.boxes.push(words); else ctx.pictures++; }
              else if (x.n === 'instrText' && field) field.instr += x.t;
              else if (x.n === 'fldChar') {
                if (x.a.fldCharType === 'begin') { if (!field) { field = { instr: '', text: '', depth: 1, data: kid(x, 'ffData') }; } else field.depth++; }
                else if (field && x.a.fldCharType === 'separate' && field.depth === 1) field.show = true;
                else if (field && x.a.fldCharType === 'end' && --field.depth === 0) {
                  var done = field, d = done.data; field = null;
                  if (d && kid(d, 'checkBox')) put('\u2610 ', false);
                  else if (d) put(mark({ label: val(kid(d, 'statusText')) || '', kind: kid(d, 'ddList') ? 'choice' : 'text', options: find(d, 'listEntry').map(val) }), false);
                  else put(merge(done.instr) || done.text, false);
                }
              }
            });
            return;
          }
          walk(c);
        });
      })(p);
      if (field && field.text) out.push([field.text, false]);
      return out;
    }
    function merge(instr) { var m = /MERGEFIELD\s+(?:"([^"]+)"|(\S+))/i.exec(instr || ''); return m ? '{{' + (m[1] || m[2]).replace(/_/g, ' ') + '}}' : ''; }
    function inline(rs) {
      var s = '', open = false, join = [];
      rs.forEach(function (r) { var b = r[1] && /\S/.test(r[0]), last = join[join.length - 1]; if (last && (last[1] === b || !/\S/.test(r[0]))) last[0] += r[0]; else join.push([r[0], b]); });
      join.forEach(function (r) { if (!r[1]) { s += r[0].replace(/\*\*/g, '*'); return; } var m = /^(\s*)([\s\S]*?)(\s*)$/.exec(r[0].replace(/\*/g, '')); s += m[2] && !/[\u0001_\n]/.test(m[2]) ? m[1] + '**' + m[2] + '**' + m[3] : r[0]; });
      return s;
    }
    return { runs: runs, inline: inline };
  }

  // ── Words → blocks ───────────────────────────────────────────────
  // What people call the details the record already holds.
  var ALIAS = {
    'customer name': 'customer name', 'customer': 'customer name', 'client name': 'customer name', 'client': 'customer name', 'homeowner': 'customer name', 'homeowner name': 'customer name', 'homeowners name': 'customer name', 'owner name': 'customer name', 'full name': 'customer name', 'customer full name': 'customer name',
    'first name': 'first name', 'customer first name': 'first name', 'firstname': 'first name',
    'address': 'property address', 'property address': 'property address', 'job address': 'property address', 'customer address': 'property address', 'project address': 'property address', 'street address': 'property address', 'property': 'property address', 'job site': 'property address', 'site address': 'property address',
    'customer phone': 'customer phone', 'homeowner phone': 'customer phone', 'phone': 'customer phone', 'phone number': 'customer phone', 'cell': 'customer phone', 'cell phone': 'customer phone',
    'customer email': 'customer email', 'homeowner email': 'customer email', 'email': 'customer email', 'email address': 'customer email', 'e mail': 'customer email',
    'today': 'today', 'todays date': 'today', 'today s date': 'today', 'current date': 'today',
    'your name': 'your name', 'rep name': 'your name', 'sales rep': 'your name', 'representative': 'your name', 'salesperson': 'your name', 'prepared by': 'your name',
    'company name': 'company name', 'company': 'company name', 'your company': 'company name', 'your company name': 'company name', 'contractor name': 'company name', 'contractor': 'company name',
    'company phone': 'company phone', 'company email': 'company email', 'company website': 'company website', 'website': 'company website'
  };
  var BLANK = /_{3,}|\u2026{2,}|\.{6,}/;
  var SIGN = /\b(signature|sign here|signed by|signed|initials?)\b/i;
  function tidyLabel(s) { return s.replace(/\*\*/g, '').replace(/[\s:;,.$\u2013\u2014-]+$/, '').replace(/^[\s:;,.\u2013\u2014()-]+/, '').replace(/\s+/g, ' ').trim(); }
  function kindFor(label) {
    if (/\$|\b(amount|price|cost|deductible|deposit|payment|balance)\b/i.test(label)) return 'money';
    if (/\bdate\b/i.test(label)) return 'date';
    if (/\b(notes?|comments?|description|details|scope|describe)\b/i.test(label)) return 'long';
    return 'text';
  }
  function boxFor(label, over) {
    var l = tidyLabel(label).slice(0, B.MAX.label), f = Object.assign({ id: B.newId('f'), label: l || 'Fill in', kind: kindFor(l) }, over || {});
    if (over && over.label != null) f.label = tidyLabel(over.label) || l || 'Fill in';
    if (f.kind === 'choice' && !(f.options && f.options.length)) f.kind = 'text';
    if (f.kind !== 'choice') delete f.options;
    var auto = ALIAS[B.keyOf(f.label)];
    if (auto && f.kind === 'text') f.auto = auto;
    return f;
  }
  /**
   * "Name: ____  Date: ____" → its boxes, or null when the line is not a form line.
   * A blank in the middle of a sentence is a detail to type, so it stays in the
   * sentence as {{…}} (see sentence below).
   */
  function formLine(s, marks) {
    if (!BLANK.test(s) && !MARK.test(s)) return null;
    var parts = s.split(/(_{3,}(?:\s*_{3,})*|\u2026{2,}|\.{6,}|\u0001\d+\u0001)/), out = [], label = '', left = '';
    for (var i = 0; i < parts.length; i += 2) {
      label = tidyLabel(parts[i]);
      var gap = parts[i + 1];
      if (gap == null) { left = label; break; }
      if (label.split(' ').length > 7) return null;
      var m = MARK.exec(gap), f = m ? marks[+m[1]] : null;
      if (!label && !f && out.length) continue;                        // a second blank for the same box
      out.push(f ? boxFor(label, Object.assign({}, f, { label: label || f.label })) : boxFor(label));
    }
    // Words under a rule ("______ / Signature") name the box before them.
    if (left) { if (out.length === 1 && out[0].label === 'Fill in' && left.split(' ').length <= 7) out[0] = boxFor(left); else return null; }
    return out.length ? out : null;
  }

  function convert(parts, fileName) {
    var ctx = { marks: [], boxes: [], pictures: 0 }, notes = [], R = reader(ctx);
    var styles = styleTable(parts['word/styles.xml']), nums = numberTable(parts['word/numbering.xml']);
    var body = path(parse(parts['word/document.xml']), 'document', 'body');
    if (!body) throw fail('That Word file is empty or damaged.');
    var blocks = [], wide = 0, title = '', extra = {}, extraList = [];
    var last = function () { return blocks[blocks.length - 1]; };
    var add = function (type, o) { var b = Object.assign({ id: B.newId('b'), type: type }, o); blocks.push(b); return b; };

    // [Customer Name] and friends. Known names use the record; the rest become boxes at the top.
    function details(s) {
      var name = function (whole, raw) {
        var label = tidyLabel(raw), k = B.keyOf(label);
        if (!k || label.length > 60 || label.split(' ').length > 6) return whole;
        if (ALIAS[k]) k = ALIAS[k];
        else if (!extra[k]) { extra[k] = 1; extraList.push(boxFor(label)); }
        return '{{' + (ALIAS[B.keyOf(label)] ? k.charAt(0).toUpperCase() + k.slice(1) : label) + '}}';
      };
      return s.replace(/\{\{\s*([^{}\n]{1,80}?)\s*\}\}|\u00ab([^\u00ab\u00bb\n]{1,80})\u00bb|<<([^<>\n]{1,80})>>|\[([A-Za-z][^[\]\n]{1,60})\](?!\()/g,
        function (m, a, b, c, d) { return name(m, a || b || c || d); });
    }
    // A blank inside a sentence: name it after the words before it.
    function sentence(s) {
      return s.replace(/(\$?\s*)(?:_{3,}(?:\s*_{3,})*|\u2026{2,}|\.{6,}|\u0001(\d+)\u0001)/g, function (m, pre, n, at) {
        var f = n != null ? ctx.marks[+n] : null, near = s.slice(0, at).split(/[.!?\n]|\{\{[^}]*\}\}|\[[^\]]*\]|_{3,}|\u0001\d+\u0001/).pop().replace(/\s+/g, ' ').trim();
        // "on ____" is a date and "$____" an amount; otherwise the few words before it, less the small ones.
        var guess = /\$/.test(pre) ? 'Amount' : (/\bon$/i.test(near) ? 'Date' : near.split(' ').slice(-3).join(' ').replace(/^((the|a|an|of|to|at|in|by|for|and|or|is|are|we|you|will|be|from|with|around|about)\b\s*)+/i, '').replace(/(\s*\b(the|a|an|of|to|at|in|by|for|and|or|is|are|will|be|from|with|around|about))+$/i, ''));
        var label = tidyLabel((f && f.label) || guess) || 'Blank', k = B.keyOf(label), i = 2;
        while (extra[k] || ALIAS[k]) { k = B.keyOf(label + ' ' + i); if (!extra[k]) { label += ' ' + i; break; } i++; }
        extra[k] = 1;
        var made = boxFor(label, Object.assign({}, f || {}, { label: label.charAt(0).toUpperCase() + label.slice(1) }, /\$/.test(pre) ? { kind: 'money' } : {}));
        delete made.auto;                                                // a guess from nearby words is not the record's
        label = made.label;
        extraList.push(made);
        return pre.replace('$', '') + '{{' + label + '}}';
      });
    }
    function text(s, list) {
      var prev = last();
      if (prev && prev.type === 'text' && prev.text.length + s.length < B.MAX.text - 4 && !prev.shut) prev.text += (list && prev.list ? '\n' : '\n\n') + s;
      else prev = add('text', { text: s });
      prev.list = !!list;
    }
    function boxes(items) {
      var signs = items.filter(function (f) { return SIGN.test(f.label); });
      if (signs.length) {
        // A date beside a signature is part of the line the page already draws.
        var b = last() && last().type === 'signatures' ? last() : add('signatures', { labels: [] });
        signs.forEach(function (f) { b.labels.push(tidyLabel(f.label.replace(SIGN, '')).replace(/^(of|by) /i, '') || 'Signature'); });
        items = items.filter(function (f) { return signs.indexOf(f) === -1 && !/\bdate\b/i.test(f.label); });
        if (!items.length) return;
      }
      if (items.length === 1 && items[0].kind === 'date' && last() && last().type === 'signatures' && /^date$/i.test(items[0].label)) return;
      var f = last() && last().type === 'fields' ? last() : add('fields', { columns: 2, items: [] });
      f.items = f.items.concat(items);
    }
    function paragraph(p) {
      var pr = kid(p, 'pPr'), chain = styleChain(styles, val(path(pr, 'pStyle')) || ''), rs = R.runs(p);
      var plain = rs.map(function (r) { return r[0]; }).join('');
      if (/\u0002/.test(plain) || on(path(pr, 'pageBreakBefore'))) { if (blocks.length && last().type !== 'pagebreak') add('pagebreak', {}); rs = rs.map(function (r) { return [r[0].replace(/\u0002/g, ''), r[1]]; }); plain = plain.replace(/\u0002/g, ''); }
      if (!/\S/.test(plain)) return;
      var nm = (chain[0] && chain[0].name) || '', level = val(path(pr, 'outlineLvl')); if (level == null) level = firstOf(chain, 'level');
      var isTitle = nm === 'title', head = isTitle || nm === 'subtitle' || /^heading \d/.test(nm) || (level != null && +level < 9);
      var line = plain.replace(/\s+/g, ' ').trim(), form = formLine(plain.replace(/\t/g, '  '), ctx.marks);
      var allBold = rs.every(function (r) { return r[1] || !/\S/.test(r[0]) || firstOf(chain, 'bold') === true; });
      var id = val(path(pr, 'numPr', 'numId')); if (id == null) id = firstOf(chain, 'num');
      var lvl = val(path(pr, 'numPr', 'ilvl')) || firstOf(chain, 'lvl') || '0', num = id && id !== '0' ? (nums[id] || {})[lvl] || { fmt: 'bullet', text: '' } : null;
      if (!head && !form && !num && allBold && line.length <= 70 && !/[.!?,;]$/.test(line) && !BOX.test(plain) && p.k.length) head = true;
      if (head && !form && line.length <= B.MAX.label) {
        line = details(line.replace(/:$/, ''));
        if (!title && !blocks.length && !/\{\{/.test(line)) { title = line; return; }
        if (isTitle && !title) { title = line; return; }
        add('heading', { text: line });
        return;
      }
      var tickBox = num && num.fmt === 'bullet' && (BOX.test(num.text) || (/wingdings/i.test(num.font) && /^[\uF06F\uF071\uF0A8oq]$/.test(num.text)));
      if (tickBox || BOX.test(plain)) {
        // "☐ Yes  ☐ No" on one line is one question or several ticks, never one long tick.
        var items = plain.split(/(?=[\u2610\u2611\u2612\u25A1\u2751\uF06F\uF0A8])/).map(function (x) { return details(sentence(x.replace(BOX, '').replace(/\s+/g, ' ').trim())); }).filter(Boolean);
        var c = last() && last().type === 'checklist' && last().items.length + items.length <= B.MAX.items ? last() : add('checklist', { answers: 'box', columns: 1, items: [] });
        c.items = c.items.concat(items);
        return;
      }
      if (form) { boxes(form); return; }
      var words = details(sentence(R.inline(rs).replace(/\t+/g, ' ').replace(/[ \u00a0]{2,}/g, ' ').trim()));
      if (!words) return;
      if (num) { var n = num.fmt === 'bullet' || num.fmt === 'none' ? '- ' : ((counts[id + lvl] = (counts[id + lvl] || 0) + 1) + '. '); text(n + words.replace(/\n/g, ' '), true); return; }
      text(words.replace(/^[\u2022\u00b7\u25CF\uF0B7]\s*/, '- '), /^[\u2022\u00b7\u25CF\uF0B7]/.test(words));
    }
    var counts = {};
    function cellText(tc) { return find(tc, 'p').map(function (p) { return R.runs(p).map(function (r) { return r[0]; }).join(''); }).join(' ').replace(/[\s\u0002]+/g, ' ').trim(); }
    function table(tbl) {
      var rows = tbl.k.filter(function (r) { return r.n === 'tr'; }).map(function (r) {
        var out = [];
        r.k.forEach(function (c) { if (c.n === 'sdt') c = path(c, 'sdtContent', 'tc') || c; if (c.n !== 'tc') return; out.push({ tc: c, s: cellText(c), span: parseInt(val(path(c, 'tcPr', 'gridSpan')) || '1', 10) || 1 }); });
        return out;
      }).filter(function (r) { return r.length; });
      if (!rows.length) return;
      var width = Math.max.apply(null, rows.map(function (r) { return r.reduce(function (n, c) { return n + c.span; }, 0); }));
      // One cell, or one row of cells, is layout: read what is inside.
      if (width === 1 || rows.length === 1) { rows.forEach(function (r) { r.forEach(function (c) { flow(c.tc); }); }); return; }
      var blank = function (c) { return !c.s.replace(/[_.\s\u2026$]/g, ''); }, boxed = function (c) { return blank(c) || MARK.test(c.s); };
      // Label | blank | Label | blank: a form drawn as a table.
      var isForm = width <= 4 && width % 2 === 0 && rows.every(function (r) { return r.every(function (c, i) { return i % 2 ? boxed(c) : (c.s && c.s.split(' ').length <= 7) || (blank(c) && r[i + 1] && blank(r[i + 1])); }); });
      if (isForm) {
        var fs = [];
        rows.forEach(function (r) { for (var i = 0; i < r.length; i += 2) if (r[i].s) { var m = r[i + 1] && MARK.exec(r[i + 1].s), f = m ? ctx.marks[+m[1]] : null; fs.push(boxFor(r[i].s, f ? Object.assign({}, f, { label: r[i].s }) : null)); } });
        boxes(fs); return;
      }
      // Every cell is "Label: ____": also a form.
      var forms = []; if (rows.every(function (r) { return r.every(function (c) { if (blank(c)) return true; var f = formLine(c.s, ctx.marks); if (f) forms = forms.concat(f); return !!f; }); }) && forms.length) { boxes(forms); return; }
      if (width > B.MAX.cols) { wide++; rows.forEach(function (r) { var s = r.map(function (c) { return c.s; }).filter(Boolean).join(' | '); if (s) text('- ' + details(sentence(s)), true); }); return; }
      var grid = rows.map(function (r) { var o = []; r.forEach(function (c) { o.push(c.s); for (var i = 1; i < c.span; i++) o.push(''); }); while (o.length < width) o.push(''); return o; });
      var head = grid.shift(), total = false;
      var cols = head.map(function (h) { h = tidyLabel(h); return { label: details(h), kind: /\$|\b(amount|price|cost|total|rate)\b/i.test(h) ? 'money' : (/\b(qty|quantity|hours|hrs|count|sq|#)\b|^#$/i.test(h) ? 'qty' : 'text') }; });
      grid = grid.filter(function (r) { if (/^(grand )?total:?$/i.test(r.filter(function (x) { return x.replace(/[_$\s.]/g, ''); })[0] || '') && cols.some(function (c) { return c.kind === 'money'; })) { total = true; return false; } return true; });
      var empty = grid.filter(function (r) { return !r.join('').replace(/[_$\s.]/g, ''); }).length;
      add('table', { columns: cols, total: total, blankRows: Math.min(30, empty), rows: grid.filter(function (r) { return r.join('').replace(/[_$\s.]/g, ''); }).map(function (r) { return { c: r.map(function (x) { return MARK.test(x) || BLANK.test(x) ? '' : details(x); }) }; }) });
    }
    function flow(n) {
      n.k.forEach(function (c) {
        if (c.n === 'p') { paragraph(c); while (ctx.boxes.length) flow(ctx.boxes.shift()); }
        else if (c.n === 'tbl') table(c);
        else if (c.n === 'sdt') { var inner = kid(c, 'sdtContent'); if (inner) flow(inner); }
        else if (c.n === 'ins' || c.n === 'customXml' || c.n === 'smartTag' || c.n === 'txbxContent') flow(c);
      });
    }
    flow(body);

    while (blocks.length && last().type === 'pagebreak') blocks.pop();
    blocks.forEach(function (b) { delete b.list; delete b.shut; if (b.type === 'signatures' && b.labels.length > B.MAX.sigs) notes.push('Only the first ' + B.MAX.sigs + ' signature lines came across.'); });
    if (extraList.length) blocks.unshift({ id: B.newId('b'), type: 'fields', columns: 2, items: extraList });
    if (!blocks.length) throw fail('There are no words in that file to work with. If it’s a scan or a picture, use PDF Templates instead.');
    if (blocks.length > B.MAX.blocks) notes.push('It’s a long one, so only the first ' + B.MAX.blocks + ' parts came across.');
    if (wide) notes.push('A table had more than ' + B.MAX.cols + ' columns, so it came across as a list.');
    if (ctx.pictures) notes.push('Pictures were left out. Your logo comes from Company Profile, and a Photos block takes the rest.');
    if ((parts.names || []).some(function (n) { return /^word\/(header|footer)\d*\.xml$/.test(n); })) notes.push('The top and bottom of the page were left out, because your look prints its own.');
    notes.push('Fonts and colors follow your look now.');
    var name = title && !/\{\{/.test(title) ? title : String(fileName || '').replace(/\.docx$/i, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
    return { template: Object.assign(B.sanitizeTemplate({ name: name, blocks: blocks, basedOn: 'word' }), { id: '' }), notes: notes };
  }

  /** A File (or { name, size, arrayBuffer() }) → { template, notes }. Errors carry .plain when the message is for the person. */
  async function fromFile(file) {
    var name = String((file && file.name) || '');
    if (/\.pdf$/i.test(name)) { var p = fail('A PDF stays exactly as it looks. Add it in PDF Templates, then place boxes on it.'); p.pdf = true; throw p; }
    if (/\.(doc|rtf|odt|pages)$/i.test(name)) throw fail('This page reads .docx files. Open yours in Word or Google Docs and save it as .docx first.');
    if (!/\.docx$/i.test(name)) throw fail('Pick a Word file that ends in .docx.');
    if (file.size > MAX_FILE) throw fail('That file is over 15 MB. Take the pictures out and try again.');
    if (typeof DecompressionStream === 'undefined') throw fail('This browser is too old to open Word files. Update it and try again.');
    var bytes = new Uint8Array(await file.arrayBuffer()), parts;
    // An older .doc renamed, or a locked file, starts with this mark instead of a zip's.
    if (bytes[0] === 0xD0 && bytes[1] === 0xCF) throw fail('That file is locked with a password or is an older Word file. Save an unlocked copy as .docx.');
    try { parts = await unzip(bytes, ['word/document.xml', 'word/styles.xml', 'word/numbering.xml']); }
    catch (e) { throw e.plain ? e : fail('That Word file is damaged and couldn’t be opened.'); }
    if (!parts['word/document.xml']) throw fail('That isn’t a Word document. Pick a file that ends in .docx.');
    return convert(parts, name);
  }

  return { fromFile: fromFile, convert: convert, parse: parse, unzip: unzip };
});

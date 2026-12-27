/**
 * template-builder-ui.js — the screens of /pro/template-builder (2026-12-22, J-055).
 *
 * Four screens: the library (ready-made formats, the company's own templates, a
 * Word file brought in), the editor (blocks, look, live page), the fill form (one
 * customer's copy), and the pages that print around an estimate.
 *
 * Everything it reads or saves goes through a `store` the page hands it
 * (template-builder.js talks to Firebase). That keeps this file free of network
 * code. Rows are built with textContent only; the live page is drawn in a
 * sandboxed iframe with scripts off, from NBDTemplateBuilder.render.
 *
 * store = {
 *   canEdit: boolean, fileable: boolean, notice?: string (shown above the library),
 *   pdfHref?: string (where a PDF goes instead),
 *   pages?: { load() → Promise<list|null>, save(list) → Promise, pdfs() → Promise<[{ id, title, pageCount, boxes }]> }
 *     (the pages around an estimate, estimate-pages-core.js; pdfs = the ones shared with the team),
 *   brand() → { brand, logoSrc, badgeArt }, userName() → string, today() → string, ymd() → string,
 *   load() → Promise<{ templates, looks }>,           saveTemplate(t) → Promise<id>,
 *   setStatus(id, 'active'|'archived') → Promise,       saveLook(name, look) → Promise<id>,
 *   customers() → Promise<[{ id, firstName, … }]>,
 *   file(customer, html, meta) → Promise<{ href }>,     claimScan?: (text) → hits
 * }
 */
(function (root) {
  'use strict';
  var B = root.NBDTemplateBuilder, FORMATS = root.NBDTemplateFormats || [], EP = root.NBDEstimatePagesCore || null;

  function el(tag, props) {
    var n = document.createElement(tag), p = props || {};
    Object.keys(p).forEach(function (k) {
      if (p[k] == null || p[k] === false) return;
      if (k === 'text') n.textContent = p[k];
      else if (k === 'cls') n.className = p[k];
      else if (k === 'on') Object.keys(p.on).forEach(function (e) { n.addEventListener(e, p.on[e]); });
      else if (k === 'value' || k === 'checked' || k === 'disabled' || k === 'hidden') n[k] = p[k];
      else n.setAttribute(k, p[k] === true ? '' : p[k]);
    });
    for (var i = 2; i < arguments.length; i++) [].concat(arguments[i]).forEach(function (c) { if (c) n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return n;
  }
  function btn(text, cls, fn, more) { return el('button', Object.assign({ type: 'button', cls: 'tb-btn ' + (cls || ''), text: text, on: { click: fn } }, more || {})); }

  function mount(host, store) {
    var S = { screen: 'library', templates: [], looks: [], showArchived: false, cur: null, dirty: false, typed: false, tab: 'edit', answers: null, customer: null, customers: null, customerErr: '', filed: null, busy: false, notes: null };
    var status = el('p', { cls: 'tb-status', role: 'status', 'aria-live': 'polite' });
    var view = el('div', { cls: 'tb-view' });
    host.textContent = '';
    host.appendChild(status);
    host.appendChild(view);
    var frame = null, timer = 0, uidN = 0;
    var nextId = function () { return 'tbx' + (++uidN); };

    function say(text, bad) { status.textContent = text || ''; status.classList.toggle('bad', !!bad); }
    function errText(e, dflt) {
      if (e && /permission/i.test(String(e.code || e.message || ''))) return 'Your account can’t do that. Ask the company owner or an admin.';
      return dflt;
    }
    function brandArgs() { return Object.assign({ brand: {}, logoSrc: '', badgeArt: null }, store.brand() || {}); }
    function pageHtml(extra) { return B.render(S.cur, Object.assign(brandArgs(), extra || {})); }
    function drawNow() {
      clearTimeout(timer);
      if (frame) frame.srcdoc = pageHtml(S.screen === 'fill' ? { answers: S.answers } : null);
    }
    function draw() { clearTimeout(timer); timer = setTimeout(drawNow, 220); }
    function touched() { S.dirty = true; draw(); drawProblems(); }
    function newFrame() {
      // No allow-scripts: the page is ours, but nothing typed into it may ever run.
      frame = el('iframe', { cls: 'tb-frame', title: 'How the page will look', sandbox: 'allow-same-origin allow-modals' });
      return frame;
    }
    // The phone's own Back goes to the list of templates, not off the page, and asks first like the button does.
    var H = root.history && root.history.pushState ? root.history : null, inside = false, stepping = false;
    function enter() { if (H && !inside) { inside = true; H.pushState({ tb: 1 }, ''); } }
    function onBack() {
      if (stepping) { stepping = false; return; }                        // our own step back, below
      if (!inside) return;
      inside = false;
      leave(function () { say(''); go('library'); });
      if (S.screen !== 'library') enter();                               // still here, being asked
    }
    function go(screen) {
      if (screen !== 'library') enter();
      else if (inside) { inside = false; stepping = true; H.back(); }
      S.screen = screen; frame = null; view.textContent = '';
      if (screen === 'library') library(); else if (screen === 'edit') editor(); else if (screen === 'pages') estimatePages(); else fill();
      if (root.scrollTo) root.scrollTo(0, 0);
      var h = view.querySelector('h2'); if (h) { h.tabIndex = -1; h.focus({ preventScroll: true }); }
    }

    // ── Library ────────────────────────────────────────────────────
    function card(name, meta, desc, actions) {
      return el('li', { cls: 'tb-card' }, el('h3', { text: name }), meta && el('p', { cls: 'tb-meta', text: meta }), desc && el('p', { text: desc }), el('div', { cls: 'tb-row' }, actions));
    }
    function library() {
      S.cur = null; S.dirty = false; S.notes = null;
      var mine = S.templates.filter(function (t) { return (t.status === 'archived') === S.showArchived; });
      var anyArchived = S.templates.some(function (t) { return t.status === 'archived'; });
      var own = el('section', { cls: 'tb-sec' },
        el('div', { cls: 'tb-sechead' }, el('h2', { text: S.showArchived ? 'Archived templates' : 'Your templates' }),
          (anyArchived || S.showArchived) && btn(S.showArchived ? 'Back to your templates' : 'Show archived', 'quiet', function () { S.showArchived = !S.showArchived; go('library'); })));
      if (!mine.length) own.appendChild(el('p', { cls: 'tb-empty', text: S.showArchived ? 'Nothing archived.' : 'None saved yet. Open a ready-made format below, change what you want, and save it here for everyone at your company.' }));
      else own.appendChild(el('ul', { cls: 'tb-cards' }, mine.map(function (t) {
        var acts = S.showArchived
          ? [store.canEdit && btn('Bring back', '', function () { setStatus(t, 'active'); })]
          : [btn('Fill it in', 'main', function () { openFill(t); }), store.canEdit && btn('Edit', '', function () { openEdit(t); }),
            store.canEdit && btn('Copy', 'quiet', function () { openEdit(B.copyOf(t, { name: (t.name + ' (copy)').slice(0, B.MAX.name) }), true); }),
            store.canEdit && btn('Archive', 'quiet', function () { setStatus(t, 'archived'); })];
        return card(t.name, t.updatedText || '', t.desc, acts);
      })));
      view.appendChild(own);
      if (S.showArchived) return;
      if (store.notice) view.insertBefore(el('p', { cls: 'tb-problems', text: store.notice }), own);
      if (store.canEdit && root.NBDTemplateImport) view.appendChild(bringIn());
      if (store.canEdit && EP && store.pages) view.appendChild(pagesCard());
      var groups = [];
      FORMATS.forEach(function (f) { if (groups.indexOf(f.category) === -1) groups.push(f.category); });
      var ready = el('section', { cls: 'tb-sec' }, el('div', { cls: 'tb-sechead' }, el('h2', { text: 'Ready-made formats' })));
      groups.forEach(function (g) {
        ready.appendChild(el('h4', { cls: 'tb-group', text: g }));
        ready.appendChild(el('ul', { cls: 'tb-cards' }, FORMATS.filter(function (f) { return f.category === g; }).map(function (f) {
          return card(f.name, '', f.desc, [
            f.id !== 'blank' && btn('Fill it in', 'main', function () { openFill(B.copyOf(f, { basedOn: f.id })); }),
            store.canEdit && btn(f.id === 'blank' ? 'Start' : 'Make it yours', f.id === 'blank' ? 'main' : '', function () { openEdit(B.copyOf(f, { basedOn: f.id, name: f.id === 'blank' ? '' : f.name }), true); })
          ]);
        })));
      });
      view.appendChild(ready);
    }
    function pdfLink(text) { return store.pdfHref ? el('a', { cls: 'tb-btn link', href: store.pdfHref, text: text }) : null; }
    function bringIn() {
      var file = el('input', { type: 'file', accept: '.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document', on: { change: function (e) {
        var f = e.target.files && e.target.files[0]; if (!f || S.busy) return;
        S.busy = true; say('Reading “' + f.name + '”…');
        root.NBDTemplateImport.fromFile(f).then(function (r) {
          S.busy = false;
          openEdit(r.template, true); S.notes = r.notes; drawNotes();
        }).catch(function (err) {
          S.busy = false; e.target.value = '';
          say(err && err.plain ? err.message : 'Couldn’t read that file. Save it again as .docx and try once more.', true);
          var go = err && err.pdf && pdfLink('Open PDF Templates'); if (go) status.appendChild(go);
        });
      } } });
      return el('section', { cls: 'tb-sec' }, el('div', { cls: 'tb-sechead' }, el('h2', { text: 'Bring in your own' })),
        el('div', { cls: 'tb-card' },
          el('p', { text: 'Pick a Word file and it turns into a template you can edit. Blank lines become boxes to fill in, and [Customer Name] fills itself in.' }),
          el('div', { cls: 'tb-row' }, el('label', { cls: 'tb-btn main tb-filebtn' }, 'Choose a Word file', file), pdfLink('Have a PDF? Keep it as it is'))));
    }
    // What a Word file left behind, until the template is saved.
    var notesBox = null;
    function drawNotes() {
      if (!notesBox) return;
      notesBox.textContent = ''; notesBox.hidden = !S.notes;
      if (!S.notes) return;
      notesBox.appendChild(el('strong', { text: 'Your file is in. Check it against the original.' }));
      notesBox.appendChild(el('ul', {}, S.notes.map(function (n) { return el('li', { text: n }); })));
    }
    function setStatus(t, to) {
      say('Saving…');
      store.setStatus(t.id, to).then(function () {
        t.status = to;
        say(to === 'archived' ? '“' + t.name + '” is archived. Nothing was deleted.' : '“' + t.name + '” is back.');
        go('library');
      }).catch(function (e) { say(errText(e, 'Couldn’t save that change. Try again.'), true); });
    }

    // ── Pages around an estimate ───────────────────────────────────
    function pagesCard() {
      return el('section', { cls: 'tb-sec' }, el('div', { cls: 'tb-sechead' }, el('h2', { text: 'Pages in your estimates' })),
        el('div', { cls: 'tb-card' },
          el('p', { text: 'Add your own cover line, an about us page, job photos and your PDFs around every estimate. Prices and signing stay as they are.' }),
          el('div', { cls: 'tb-row' }, btn('Set up estimate pages', 'main', openPages))));
    }
    function openPages() {
      if (S.busy) return;
      S.busy = true; say('Loading…');
      Promise.all([store.pages.load(), store.pages.pdfs().then(function (x) { return x || []; }, function () { return null; })]).then(function (r) {
        S.busy = false; S.pages = EP.sanitizePages(r[0] || []); S.pdfs = r[1]; S.dirty = false; say(''); go('pages');
      }).catch(function () { S.busy = false; say('Couldn’t load your estimate pages. Try again.', true); });
    }
    function savePages() {
      if (S.busy) return Promise.resolve(false);
      S.busy = true; say('Saving…');
      var clean = EP.sanitizePages(S.pages);
      return store.pages.save(clean).then(function () { S.busy = false; S.pages = clean; S.dirty = false; var off = clean.filter(cantPrint)[0];
        say(off ? 'Saved, but “' + off.title + '” can’t print yet. Until it can, your estimates print without your pages.' : 'Saved. Your next estimate prints with these pages.', !!off); return true; })
        .catch(function (e) { S.busy = false; say(errText(e, 'Couldn’t save. Try again.'), true); return false; });
    }
    var ABOUT = { cover: 'The first page, with the customer’s name and address.', estimate: 'Always here. It prints the way it does today.', photos: 'The photos you tap on each estimate. No photos picked, no page.', template: 'From your templates, filled in for the customer.', pdf: 'Your PDF, page for page.' };
    // The same reasons the server gives (functions/estimate-pages.js), said while there is time to fix them.
    function cantPrint(p) {
      if (p.type !== 'template' || !p.on) return '';
      var t = S.templates.filter(function (x) { return x.id === p.ref && x.status !== 'archived'; })[0];
      if (!t) return 'It isn’t in your templates any more, so it can’t print. Remove it, or bring the template back.';
      if (t.blocks.some(function (b) { return b.type === 'signatures' && b.labels.length; })) return 'It has signature lines, so it can’t print here. The estimate has its own place to sign.';
      var stop = B.findProblems(t, null, { claimScan: store.claimScan }).filter(function (x) { return x.level === 'stop'; })[0];
      return stop ? 'It can’t print yet. ' + stop.message : '';
    }
    function estimatePages() {
      var list = el('ol', { cls: 'tb-blocks tb-pages' }), adder = el('div', { cls: 'tb-add tb-pages' });
      function changed(next, keep) { S.pages = next; S.dirty = true; draw(keep); }
      function name(p) { return p.type === 'cover' ? 'Cover' : (p.type === 'estimate' ? 'Your estimate' : p.title); }
      function draw(keep) {
        list.textContent = '';
        S.pages.forEach(function (p, i) {
          var nudge = function (by, mark, word) { return btn(mark, 'quiet', function () { changed(EP.move(S.pages, p.id, by), p.id + by); }, { 'aria-label': 'Move ' + name(p) + ' ' + word, 'data-k': p.id + by, disabled: i < 1 || i + by < 1 || i + by >= S.pages.length }); };
          var why = el('p', { cls: 'tb-hint bad' }), warn = function () { why.textContent = cantPrint(p); why.hidden = !why.textContent; };
          warn();
          list.appendChild(el('li', { cls: 'tb-block tb-page-row' },
            el('div', { cls: 'tb-pagehead' },
              p.type === 'estimate' ? el('strong', { text: name(p) }) : tick(name(p), p.on, function (v) { p.on = v; S.dirty = true; mark(); warn(); }),
              el('div', { cls: 'tb-row' }, i ? [nudge(-1, '↑', 'up'), nudge(1, '↓', 'down')] : null,
                (p.type === 'template' || p.type === 'pdf') && btn('Remove', 'quiet', function () { changed(S.pages.filter(function (x) { return x !== p; })); }, { 'aria-label': 'Remove ' + name(p) }))),
            el('p', { cls: 'tb-hint', text: ABOUT[p.type] }),
            why,
            p.type === 'cover' && field('Line on the cover', input(p.line, function (v) { p.line = v; S.dirty = true; mark(); }, { maxlength: EP.MAX.line, placeholder: 'Built to last. Priced to fit.' }), 'Leave it empty to keep the usual line.')));
        });
        adder.textContent = '';
        var has = {}; S.pages.forEach(function (p) { has[p.id] = 1; });
        var own = S.templates.filter(function (t) { return t.status !== 'archived' && !has['template-' + t.id]; });
        var free = (S.pdfs || []).filter(function (x) { return !has['pdf-' + x.id]; }), pdfs = free.filter(function (x) { return !x.boxes; });
        var add = function (type, rows) { return function (id) { var x = rows.filter(function (r) { return r.id === id; })[0]; if (x) changed(EP.sanitizePages(S.pages.concat([{ type: type, ref: x.id, title: x.name || x.title, on: true }]))); }; };
        adder.appendChild(el('h3', { text: 'Add a page' }));
        adder.appendChild(own.length ? field('From your templates', select('', [['', 'Pick a template…']].concat(own.map(function (t) { return [t.id, t.name]; })), add('template', own)))
          : el('p', { cls: 'tb-hint', text: 'Save a template first, like About us, and it shows up here.' }));
        adder.appendChild(pdfs.length ? field('From your PDFs', select('', [['', 'Pick a PDF…']].concat(pdfs.map(function (x) { return [x.id, x.title + ' (' + x.pageCount + (x.pageCount === 1 ? ' page)' : ' pages)')]; })), add('pdf', pdfs)))
          : el('p', { cls: 'tb-hint', text: S.pdfs === null ? 'Couldn’t load your PDFs. Reload to try again.' : 'To add a PDF, put it in PDF Templates and tick “Share with my team”. One with boxes to fill in or sign goes out on its own, so it isn’t listed.' }));
        var link = pdfLink('Open PDF Templates'); if (link) adder.appendChild(link);
        mark();
        var at = keep && list.querySelector('[data-k="' + keep + '"]'); if (at && !at.disabled) at.focus();
      }
      function mark() { saved.textContent = S.dirty ? 'Not saved yet' : ''; }
      var saved = el('span', { cls: 'tb-saved' });
      view.appendChild(el('div', { cls: 'tb-bar' }, btn('← Templates', 'quiet', function () { leave(function () { go('library'); }); }), el('h2', { text: 'Pages in your estimates' }), saved,
        el('div', { cls: 'tb-row' }, btn('Save', 'main', function () { savePages().then(function (ok) { if (ok) draw(); }); }))));
      view.appendChild(el('p', { cls: 'tb-meta', text: 'They print in this order with the Customer Total copy and the Single Quote. You can leave one out on any estimate. The copy a customer signs stays just the estimate.' }));
      view.appendChild(list); view.appendChild(adder);
      draw();
    }

    // ── Editor ─────────────────────────────────────────────────────
    function openEdit(t, isNew) {
      S.cur = Object.assign(B.sanitizeTemplate(JSON.parse(JSON.stringify(t))), { id: isNew ? '' : t.id });
      S.dirty = !!isNew && !!S.cur.blocks.length; S.tab = 'edit'; say('');
      go('edit');
    }
    function field(label, input, hint) {
      input.id = input.id || nextId();
      return el('div', { cls: 'tb-field' }, el('label', { for: input.id, text: label }), input, hint && el('p', { cls: 'tb-hint', text: hint }));
    }
    function input(value, onInput, more) { return el('input', Object.assign({ type: 'text', cls: 'tb-in', value: value || '', autocomplete: 'off', on: { input: function (e) { onInput(e.target.value); } } }, more || {})); }
    function area(value, onInput, more) { return el('textarea', Object.assign({ cls: 'tb-in', rows: 4, value: value || '', on: { input: function (e) { onInput(e.target.value); } } }, more || {})); }
    function select(value, pairs, onPick, more) {
      return el('select', Object.assign({ cls: 'tb-in', on: { change: function (e) { onPick(e.target.value); } } }, more || {}), pairs.map(function (p) { return el('option', { value: p[0], text: p[1], selected: p[0] === value }); }));
    }
    function tick(label, on, fn) { return el('label', { cls: 'tb-tick' }, el('input', { type: 'checkbox', checked: !!on, on: { change: function (e) { fn(e.target.checked); } } }), el('span', { text: label })); }

    var problemBox = null, blockBox = null, savedBar = null, title = null;
    function problems() { return B.findProblems(S.cur, S.screen === 'fill' ? S.answers : null, { claimScan: store.claimScan }); }
    function drawProblems() {
      if (!problemBox) return;
      var ps = problems();
      problemBox.textContent = '';
      problemBox.hidden = !ps.length;
      if (ps.length) {
        // An empty box is not a mistake yet, so it is listed without the red.
        var wrong = ps.some(function (p) { return p.level === 'stop' && p.code !== 'required'; }), empty = ps.some(function (p) { return p.code === 'required'; });
        problemBox.appendChild(el('strong', { text: wrong ? 'Fix before you use it' : (empty ? 'Still to fill in' : 'Worth a look') }));
        problemBox.appendChild(el('ul', {}, ps.slice(0, 8).map(function (p) { return el('li', { cls: p.code === 'required' ? 'fix' : p.level, text: p.message }); })));
      }
      if (savedBar) savedBar.textContent = S.dirty ? 'Not saved yet' : (S.cur.id ? 'Saved' : '');
    }

    function insertMenu(getEl, onText) {
      var names = B.DETAILS.map(function (d) { return d.label; });
      B.fieldsOf(S.cur).forEach(function (f) { if (f.label && names.indexOf(f.label) === -1) names.push(f.label); });
      var menu = select('', [['', 'Insert a detail…']].concat(names.map(function (n) { return [n, n]; })), function (v) {
        if (!v) return;
        var t = getEl(), at = typeof t.selectionStart === 'number' ? t.selectionStart : t.value.length, end = typeof t.selectionEnd === 'number' ? t.selectionEnd : at;
        var tok = '{{' + v + '}}';
        t.value = t.value.slice(0, at) + tok + t.value.slice(end);
        onText(t.value);
        t.focus(); if (t.setSelectionRange) t.setSelectionRange(at + tok.length, at + tok.length);
        menu.value = '';
      }, { 'aria-label': 'Insert a detail' });
      return menu;
    }
    function lines(value, onList, more) {
      // One per line: the quickest way to type or paste a list on a phone.
      return area((value || []).join('\n'), function (v) { onList(v.split('\n').map(function (x) { return x.trim(); }).filter(Boolean)); }, more);
    }
    function itemRow(kids, label, i, arr, redraw) {
      return el('div', { cls: 'tb-item' }, el('div', { cls: 'tb-itembody' }, kids),
        el('div', { cls: 'tb-itemtools' },
          btn('↑', 'icon', function () { move(arr, i, -1); redraw(); }, { 'aria-label': 'Move ' + label + ' up', disabled: i === 0 }),
          btn('↓', 'icon', function () { move(arr, i, 1); redraw(); }, { 'aria-label': 'Move ' + label + ' down', disabled: i === arr.length - 1 }),
          btn('✕', 'icon', function () { arr.splice(i, 1); redraw(); }, { 'aria-label': 'Remove ' + label })));
    }
    // Preset rows are typed one line each, first column only. Lines added, taken out, moved or
    // retyped leave the rest of every row where it was.
    function keepCells(rows, firsts) {
      var used = {}, prev = -1, at = firsts.map(function (x) { for (var k = 0; k < rows.length; k++) if (!used[k] && rows[k].c[0] === x) { used[k] = 1; return k; } return -1; });
      return firsts.map(function (x, i) {
        var k = at[i];
        if (k === -1 && prev + 1 < rows.length && !used[prev + 1]) { k = prev + 1; used[k] = 1; }   // the line that stood here, retyped
        if (k !== -1) prev = k;
        return { c: [x].concat(k === -1 ? [] : rows[k].c.slice(1)) };
      });
    }
    function move(arr, i, by) { var j = i + by; if (j < 0 || j >= arr.length) return; var x = arr[i]; arr[i] = arr[j]; arr[j] = x; }

    function blockForm(b, redraw) {
      var t, wrap = el('div', { cls: 'tb-form' });
      var add = function (n) { wrap.appendChild(n); };
      if (b.type === 'heading') add(field('Heading', input(b.text, function (v) { b.text = v; touched(); }, { maxlength: B.MAX.label })));
      if (b.type === 'text' || b.type === 'note') {
        var set = function (v) { b.text = v; touched(); };
        t = area(b.text, set, { rows: 6, maxlength: B.MAX.text });
        add(field('Words', t, 'Start a line with - for a bullet or 1. for a number. Put ** around words to make them bold.'));
        add(insertMenu(function () { return t; }, set));
      }
      if (b.type === 'fields') {
        b.items.forEach(function (f, i) {
          var kids = [el('div', { cls: 'tb-two' },
            field('Box name', input(f.label, function (v) { f.label = v; touched(); }, { maxlength: B.MAX.label })),
            field('Kind', select(f.kind, B.FIELD_KINDS, function (v) { f.kind = v; if (v === 'choice' && !f.options) f.options = ['Yes', 'No']; touched(); redraw(); })))];
          if (f.kind === 'choice') kids.push(field('Choices, one per line', lines(f.options, function (v) { f.options = v.slice(0, B.MAX.options); touched(); }, { rows: 3 })));
          if (f.kind === 'text' || f.kind === 'long') kids.push(field('Fill it in from', select(f.auto || '', [['', 'I’ll type it each time']].concat(B.DETAILS.map(function (d) { return [d.key, d.label]; })), function (v) { if (v) f.auto = v; else delete f.auto; touched(); })));
          if (f.kind !== 'check') kids.push(tick('Must be filled in', f.required, function (v) { if (v) f.required = true; else delete f.required; touched(); }));
          add(itemRow(kids, f.label || 'box', i, b.items, function () { touched(); redraw(); }));
        });
        add(el('div', { cls: 'tb-row' }, btn('Add a box', '', function () { b.items.push({ id: B.newId('f'), label: '', kind: 'text' }); touched(); redraw(); }, { disabled: b.items.length >= B.MAX.items }),
          tick('Two across', b.columns === 2, function (v) { b.columns = v ? 2 : 1; touched(); })));
      }
      if (b.type === 'checklist') {
        add(field('Things to check, one per line', lines(b.items, function (v) { b.items = v.slice(0, B.MAX.items); touched(); }, { rows: 7 })));
        add(field('Answer with', select(b.answers, [['box', 'A box to tick'], ['yesno', 'Yes or No']], function (v) { b.answers = v; touched(); })));
        add(tick('Two across', b.columns === 2, function (v) { b.columns = v ? 2 : 1; touched(); }));
      }
      if (b.type === 'table') {
        var were = b.columns.slice(), rowsNow = b.rows;
        // A column moved or taken out takes its own words along and leaves the rest.
        var columnsChanged = function () {
          b.rows = b.rows.map(function (r) { return { c: b.columns.map(function (c) { return r.c[were.indexOf(c)] || ''; }) }; }).filter(function (r) { return r.c.join('').trim(); });
          touched(); redraw();
        };
        b.columns.forEach(function (c, i) {
          add(itemRow([el('div', { cls: 'tb-two' },
            field('Column', input(c.label, function (v) { c.label = v; touched(); }, { maxlength: B.MAX.label })),
            field('Kind', select(c.kind, B.COLUMN_KINDS, function (v) { c.kind = v; touched(); })))], c.label || 'column', i, b.columns, columnsChanged));
        });
        add(el('div', { cls: 'tb-row' }, btn('Add a column', '', function () { b.columns.push({ label: '', kind: 'text' }); touched(); redraw(); }, { disabled: b.columns.length >= B.MAX.cols })));
        add(field('Rows that are always there, one per line', lines(b.rows.map(function (r) { return r.c[0]; }), function (v) {
          b.rows = keepCells(rowsNow, v.slice(0, B.MAX.rows)); touched();
        }, { rows: 4 }), 'Fills the first column, like Shingles or Drip edge.'));
        add(field('Empty lines on a printed blank', input(String(b.blankRows), function (v) { b.blankRows = Math.min(30, Math.max(0, parseInt(v, 10) || 0)); touched(); }, { type: 'number', min: 0, max: 30, inputmode: 'numeric' })));
        add(tick('Add up the last amount column', b.total, function (v) { b.total = v; touched(); }));
      }
      if (b.type === 'photos') {
        add(field('Photos across', select(String(b.columns), [['1', 'One'], ['2', 'Two'], ['3', 'Three']], function (v) { b.columns = +v; touched(); })));
        add(field('Empty spots on a printed blank', input(String(b.slots), function (v) { b.slots = Math.min(B.MAX.slots, Math.max(1, parseInt(v, 10) || 1)); touched(); }, { type: 'number', min: 1, max: B.MAX.slots, inputmode: 'numeric' })));
      }
      if (b.type === 'signatures') {
        add(field('Who signs, one per line', lines(b.labels, function (v) { b.labels = v.slice(0, B.MAX.sigs); touched(); }, { rows: 3 })));
        add(el('p', { cls: 'tb-hint', text: B.BLOCKS.signatures.hint }));
      }
      if (b.type === 'divider' || b.type === 'pagebreak') add(el('p', { cls: 'tb-hint', text: B.BLOCKS[b.type].hint + '.' }));
      return wrap;
    }
    function summary(b) {
      if (b.type === 'fields') return b.items.map(function (f) { return f.label; }).filter(Boolean).join(', ');
      if (b.type === 'checklist') return b.items.join(', ');
      if (b.type === 'table') return b.columns.map(function (c) { return c.label; }).join(', ');
      if (b.type === 'signatures') return b.labels.join(', ');
      return b.text || '';
    }
    function drawBlocks(openId) {
      blockBox.textContent = '';
      S.cur.blocks.forEach(function (b, i) {
        var redraw = function () { drawBlocks(b.id); drawProblems(); };
        var name = B.BLOCKS[b.type].label, open = openId === b.id;
        var body = el('div', { cls: 'tb-blockbody', hidden: !open });
        if (open) body.appendChild(blockForm(b, redraw));
        var sum = summary(b);
        blockBox.appendChild(el('li', { cls: 'tb-block' + (open ? ' open' : '') },
          el('div', { cls: 'tb-blockhead' },
            el('button', { type: 'button', cls: 'tb-open', 'aria-expanded': open ? 'true' : 'false', on: { click: function () { drawBlocks(open ? '' : b.id); } } },
              el('strong', { text: name }), el('span', { text: sum.replace(/\s+/g, ' ').slice(0, 80) })),
            el('div', { cls: 'tb-itemtools' },
              btn('↑', 'icon', function () { move(S.cur.blocks, i, -1); touched(); drawBlocks(openId); }, { 'aria-label': 'Move ' + name + ' up', disabled: i === 0 }),
              btn('↓', 'icon', function () { move(S.cur.blocks, i, 1); touched(); drawBlocks(openId); }, { 'aria-label': 'Move ' + name + ' down', disabled: i === S.cur.blocks.length - 1 }),
              btn('✕', 'icon', function () {
                var gone = S.cur.blocks.splice(i, 1)[0]; touched(); drawBlocks('');
                say('Removed “' + name + '”.');
                status.appendChild(btn('Undo', 'link', function () { S.cur.blocks.splice(i, 0, gone); touched(); drawBlocks(gone.id); say(''); }));
              }, { 'aria-label': 'Remove ' + name }))),
          body));
      });
      if (!S.cur.blocks.length) blockBox.appendChild(el('li', { cls: 'tb-empty', text: 'Nothing here yet. Add a block below.' }));
    }
    function lookPanel() {
      var box = el('div', { cls: 'tb-look' });
      function redraw() {
        box.textContent = '';
        var L = S.cur.look;
        var same = function (x) { return JSON.stringify(B.sanitizeLook(x)) === JSON.stringify(L); };
        var chips = function (rows) { return el('div', { cls: 'tb-chips' }, rows.map(function (r) { return el('button', { type: 'button', cls: 'tb-chip', 'aria-pressed': same(r.look) ? 'true' : 'false', text: r.name, on: { click: function () { S.cur.look = B.sanitizeLook(r.look); touched(); redraw(); } } }); })); };
        box.appendChild(el('h3', { text: 'Pick a look' }));
        box.appendChild(chips(B.READY_LOOKS));
        if (S.looks.length) { box.appendChild(el('h3', { text: 'Your saved looks' })); box.appendChild(chips(S.looks)); }
        box.appendChild(el('h3', { text: 'Or set it yourself' }));
        var names = { header: 'Top of the page', headings: 'Section titles', size: 'Text size', spacing: 'Spacing', ink: 'Color' };
        box.appendChild(el('div', { cls: 'tb-two' }, Object.keys(B.LOOK_OPTIONS).map(function (k) { return field(names[k], select(L[k], B.LOOK_OPTIONS[k], function (v) { L[k] = v; touched(); redraw(); })); })));
        box.appendChild(el('div', { cls: 'tb-ticks' }, B.LOOK_SWITCHES.map(function (s) { return tick(s[1], L[s[0]], function (v) { L[s[0]] = v; touched(); redraw(); }); })));
        box.appendChild(el('p', { cls: 'tb-hint', text: 'Your logo, colors and contact lines come from Settings, Company Profile, so every page matches.' }));
        var nm = input('', function () {}, { maxlength: 60, placeholder: 'Name this look' });
        nm.setAttribute('aria-label', 'Name this look');
        box.appendChild(el('div', { cls: 'tb-row' }, nm, btn('Save this look', '', function () {
          var n = nm.value.trim(); if (!n) { say('Give the look a name first.', true); nm.focus(); return; }
          say('Saving…');
          store.saveLook(n, B.sanitizeLook(L)).then(function (id) { S.looks.push({ id: id, name: n, look: B.sanitizeLook(L) }); say('“' + n + '” is saved for your whole company.'); redraw(); })
            .catch(function (e) { say(errText(e, 'Couldn’t save that look. Try again.'), true); });
        })));
      }
      redraw();
      return box;
    }
    function tabs(list, panes) {
      var bar = el('div', { cls: 'tb-tabs', role: 'tablist' });
      var show = function (k) {
        S.tab = k;
        [].forEach.call(bar.children, function (b) { b.setAttribute('aria-selected', b.getAttribute('data-tab') === k ? 'true' : 'false'); });
        Object.keys(panes).forEach(function (p) { panes[p].classList.toggle('on', p === k); });
        if (k === 'page') drawNow();
      };
      list.forEach(function (t) { bar.appendChild(el('button', { type: 'button', role: 'tab', 'data-tab': t[0], cls: 'tb-tab' + (t[2] ? ' ' + t[2] : ''), text: t[1], on: { click: function () { show(t[0]); } } })); });
      return { bar: bar, show: show };
    }
    function unsaved() { return S.screen === 'fill' ? S.typed : S.dirty && (S.screen === 'edit' || S.screen === 'pages'); }
    function leave(then) {
      var pages = S.screen === 'pages';
      if (!unsaved()) { then(); return; }
      if (S.screen === 'fill') {
        say('What you typed isn’t saved to a customer yet.', true);
        status.appendChild(btn('Keep going', 'link', function () { say(''); }));
        status.appendChild(btn('Leave without saving', 'link', function () { S.typed = false; say(''); then(); }));
        if (status.scrollIntoView) status.scrollIntoView({ block: 'center' });
        return;
      }
      say('Your changes to “' + (pages ? 'Pages in your estimates' : (S.cur.name || 'this template')) + '” aren’t saved.', true);
      status.appendChild(btn('Save them', 'link', function () { (pages ? savePages() : save()).then(function (ok) { if (ok) then(); }); }));
      status.appendChild(btn('Leave without saving', 'link', function () { S.dirty = false; say(''); then(); }));
      if (status.scrollIntoView) status.scrollIntoView({ block: 'center' });
    }
    function save() {
      if (S.busy) return Promise.resolve(false);
      var clean = B.sanitizeTemplate(S.cur);
      if (!clean.name) { say('Give the template a name first.', true); var n = view.querySelector('#tbName'); if (n) n.focus(); return Promise.resolve(false); }
      S.busy = true; say('Saving…');
      return store.saveTemplate(Object.assign({}, clean, { id: S.cur.id || '' })).then(function (id) {
        S.busy = false; S.cur.id = id; S.dirty = false; S.notes = null; drawNotes();
        var at = S.templates.map(function (t) { return t.id; }).indexOf(id), row = Object.assign({}, clean, { id: id, updatedText: 'Saved just now' });
        if (at === -1) S.templates.unshift(row); else S.templates[at] = row;
        title.textContent = 'Edit template'; say('Saved. Everyone at your company can fill it in.'); drawProblems();
        return true;
      }).catch(function (e) { S.busy = false; say(errText(e, 'Couldn’t save. Your changes are still here, so try again.'), true); return false; });
    }
    function editor() {
      var name = input(S.cur.name, function (v) { S.cur.name = v; touched(); }, { id: 'tbName', maxlength: B.MAX.name, placeholder: 'Template name' });
      var desc = input(S.cur.desc, function (v) { S.cur.desc = v; S.dirty = true; drawProblems(); }, { maxlength: B.MAX.desc, placeholder: 'When your team should use it' });
      problemBox = el('div', { cls: 'tb-problems', role: 'status' });
      notesBox = el('div', { cls: 'tb-problems', role: 'status', hidden: true });
      blockBox = el('ol', { cls: 'tb-blocks' });
      savedBar = el('span', { cls: 'tb-saved' });
      title = el('h2', { text: S.cur.id ? 'Edit template' : 'New template' });
      var adder = el('div', { cls: 'tb-add' }, el('h3', { text: 'Add a block' }), el('div', { cls: 'tb-chips' }, B.BLOCK_ORDER.map(function (k) {
        return el('button', { type: 'button', cls: 'tb-chip', text: B.BLOCKS[k].label, title: B.BLOCKS[k].hint, on: { click: function () {
          if (S.cur.blocks.length >= B.MAX.blocks) { say('That’s the most blocks one template can hold.', true); return; }
          var b = B.newBlock(k); S.cur.blocks.push(b); touched(); drawBlocks(b.id);
          var last = blockBox.lastElementChild; if (last && last.scrollIntoView) last.scrollIntoView({ block: 'nearest' });
        } } });
      })));
      var panes = {
        edit: el('div', { cls: 'tb-pane', role: 'tabpanel' }, el('div', { cls: 'tb-two' }, field('Template name', name), field('What it’s for', desc)), blockBox, adder),
        look: el('div', { cls: 'tb-pane', role: 'tabpanel' }, lookPanel()),
        page: el('div', { cls: 'tb-pane tb-pagepane', role: 'tabpanel' }, newFrame())
      };
      var t = tabs([['edit', 'Blocks'], ['look', 'Look'], ['page', 'See the page', 'phone']], panes);
      view.appendChild(el('div', { cls: 'tb-bar' }, btn('← Templates', 'quiet', function () { leave(function () { go('library'); }); }), title, savedBar,
        el('div', { cls: 'tb-row' }, btn('Print a blank', '', printBlank), btn('Fill it in', '', function () { leave(function () { openFill(S.cur); }); }), btn('Save', 'main', save))));
      view.appendChild(notesBox); view.appendChild(problemBox);
      view.appendChild(el('div', { cls: 'tb-split' }, el('div', { cls: 'tb-left' }, t.bar, panes.edit, panes.look), panes.page));
      drawBlocks(''); t.show('edit'); drawNow(); drawProblems(); drawNotes();
    }
    // Printed from the sandboxed page itself, so paper shows the page and nothing else.
    function printHtml(html) {
      var f = el('iframe', { cls: 'tb-printer', title: 'Printing', 'aria-hidden': 'true', tabindex: '-1', sandbox: 'allow-same-origin allow-modals' });
      f.addEventListener('load', function () {
        setTimeout(function () { try { f.contentWindow.focus(); f.contentWindow.print(); } catch (e) { say('This browser couldn’t open the print window.', true); } }, 350);
        setTimeout(function () { f.remove(); }, 120000);
      });
      [].forEach.call(document.querySelectorAll('.tb-printer'), function (x) { x.remove(); });
      f.srcdoc = html;
      document.body.appendChild(f);
    }
    function stops() { return problems().filter(function (p) { return p.level === 'stop'; }); }
    function printBlank() {
      var bad = stops(); if (bad.length) { say(bad[0].message, true); return; }
      printHtml(pageHtml({ blank: true }));
    }

    // ── Fill form ──────────────────────────────────────────────────
    function openFill(t) {
      S.cur = Object.assign(B.sanitizeTemplate(JSON.parse(JSON.stringify(t))), { id: t.id || '' });
      S.customer = null; S.filed = null; S.dirty = false; S.typed = false; S.tab = 'edit'; say('');
      S.answers = B.startAnswers(S.cur, detailsFor(null));
      go('fill');
      if (!S.customers) {
        store.customers().then(function (rows) { S.customers = rows || []; S.customerErr = ''; }, function () { S.customers = null; S.customerErr = 'Couldn’t load your customers. You can still type everything in and print it.'; })
          .then(function () { if (S.screen === 'fill') drawCustomers(); });
      }
    }
    function detailsFor(c) { return B.buildDetails({ customer: c || {}, brand: brandArgs().brand, today: store.today(), userName: store.userName() }); }
    function custLabel(c) { var d = B.buildDetails({ customer: c }); return [d['customer name'] || 'No name', d['property address']].filter(Boolean).join(' · '); }
    var custBox = null, custSearch = null, answersBox = null, filedBox = null;
    function drawCustomers() {
      if (!custBox) return;
      custBox.textContent = '';
      if (S.customerErr) { custBox.appendChild(el('li', { cls: 'tb-empty', text: S.customerErr })); return; }
      if (!S.customers) { custBox.appendChild(el('li', { cls: 'tb-empty', text: 'Loading your customers…' })); return; }
      if (S.customer) return;
      var q = custSearch.value.trim().toLowerCase();
      var hits = S.customers.filter(function (c) { return !q || custLabel(c).toLowerCase().indexOf(q) !== -1; });
      hits.slice(0, 8).forEach(function (c) { custBox.appendChild(el('li', {}, el('button', { type: 'button', cls: 'tb-cust', text: custLabel(c), on: { click: function () { chooseCustomer(c); } } }))); });
      if (!hits.length) custBox.appendChild(el('li', { cls: 'tb-empty', text: 'No customer matches that.' }));
      else if (hits.length > 8) custBox.appendChild(el('li', { cls: 'tb-empty', text: (hits.length - 8) + ' more. Type a name or an address.' }));
    }
    // A new customer refreshes what came from the record and keeps what was typed.
    function chooseCustomer(c) {
      var before = detailsFor(S.customer), now = detailsFor(c);
      B.DETAILS.forEach(function (d) { if (S.answers.details[d.key] === before[d.key]) S.answers.details[d.key] = now[d.key]; });
      B.fieldsOf(S.cur).forEach(function (f) { if (f.auto && (S.answers.fields[f.id] || '') === (before[f.auto] || '')) S.answers.fields[f.id] = now[f.auto]; });
      S.customer = c; S.filed = null;
      go('fill');
    }
    function changed() { S.typed = true; S.filed = null; if (filedBox) filedBox.textContent = ''; draw(); drawProblems(); }
    function readPhoto(file) {
      // Redrawn through a canvas: smaller, and the camera's location data stays behind.
      return new Promise(function (ok, no) {
        var url = URL.createObjectURL(file), im = new Image();
        im.onload = function () {
          var k = Math.min(1, 1100 / Math.max(im.naturalWidth, im.naturalHeight)), cv = document.createElement('canvas');
          cv.width = Math.max(1, Math.round(im.naturalWidth * k)); cv.height = Math.max(1, Math.round(im.naturalHeight * k));
          cv.getContext('2d').drawImage(im, 0, 0, cv.width, cv.height);
          URL.revokeObjectURL(url);
          ok(cv.toDataURL('image/jpeg', 0.74));
        };
        im.onerror = function () { URL.revokeObjectURL(url); no(new Error('not a picture')); };
        im.src = url;
      });
    }
    function answerForm() {
      var A = S.answers, out = [];
      var det = B.detailsUsed(S.cur);
      if (det.length) out.push(el('fieldset', { cls: 'tb-set' }, el('legend', { text: 'From the customer record' }), el('div', { cls: 'tb-two' }, det.map(function (d) {
        return field(d.label, input(A.details[d.key], function (v) { A.details[d.key] = v; changed(); }));
      }))));
      var head = '';
      S.cur.blocks.forEach(function (b) {
        if (b.type === 'heading') { head = b.text; return; }
        var kids = [];
        if (b.type === 'fields') kids.push(el('div', { cls: 'tb-two' }, b.items.map(function (f) {
          var set = function (v) { A.fields[f.id] = v; changed(); }, v = A.fields[f.id];
          if (f.kind === 'check') return tick(f.label, v === true, set);
          var i = f.kind === 'long' ? area(v, set, { maxlength: 3000 })
            : f.kind === 'choice' ? select(v || '', [['', 'Pick one']].concat((f.options || []).map(function (o) { return [o, o]; })), set)
              : input(v, set, f.kind === 'date' ? { type: 'date' } : (f.kind === 'money' ? { inputmode: 'decimal', placeholder: '$0.00' } : { maxlength: B.MAX.line }));
          var w = field(f.label + (f.required ? ' (required)' : ''), i);
          if (f.kind === 'long') w.classList.add('wide');
          return w;
        })));
        if (b.type === 'checklist') {
          var marks = A.checks[b.id] = A.checks[b.id] || {};
          kids.push(el('div', { cls: 'tb-ticks' }, b.items.map(function (x, i) {
            return b.answers === 'yesno'
              ? field(x, select(marks[i] || '', [['', 'Leave blank'], ['yes', 'Yes'], ['no', 'No']], function (v) { if (v) marks[i] = v; else delete marks[i]; changed(); }))
              : tick(x, marks[i] === true, function (v) { if (v) marks[i] = true; else delete marks[i]; changed(); });
          })));
        }
        if (b.type === 'table') kids.push(tableForm(b));
        if (b.type === 'photos') kids.push(photoForm(b));
        if (!kids.length) return;
        out.push(el('fieldset', { cls: 'tb-set' }, el('legend', { text: head || (b.type === 'fields' ? 'Details' : B.BLOCKS[b.type].label) }), kids));
        head = '';
      });
      if (!out.length) out.push(el('p', { cls: 'tb-empty', text: 'This one has nothing to fill in. It’s ready to print.' }));
      return out;
    }
    function tableForm(b) {
      var rows = S.answers.tables[b.id] = S.answers.tables[b.id] || [], box = el('div', { cls: 'tb-rows' });
      (function redraw() {
        box.textContent = '';
        rows.forEach(function (r, i) {
          box.appendChild(el('div', { cls: 'tb-item' }, el('div', { cls: 'tb-itembody tb-cells' }, b.columns.map(function (c, j) {
            return field(c.label || 'Column ' + (j + 1), input(r[j] || '', function (v) { r[j] = v; changed(); }, { maxlength: B.MAX.line, inputmode: c.kind === 'text' ? null : 'decimal' }));
          })), el('div', { cls: 'tb-itemtools' }, btn('✕', 'icon', function () { rows.splice(i, 1); changed(); redraw(); }, { 'aria-label': 'Remove row ' + (i + 1) }))));
        });
        box.appendChild(btn('Add a row', '', function () { if (rows.length >= B.MAX.rows) return; rows.push(b.columns.map(function () { return ''; })); redraw(); changed(); }));
      })();
      return box;
    }
    function photoForm(b) {
      var pics = S.answers.photos[b.id] = S.answers.photos[b.id] || [], box = el('div', { cls: 'tb-rows' });
      (function redraw() {
        box.textContent = '';
        pics.forEach(function (p, i) {
          box.appendChild(el('div', { cls: 'tb-item' }, el('img', { cls: 'tb-thumb', src: p.src, alt: 'Photo ' + (i + 1) }), el('div', { cls: 'tb-itembody' }, field('Caption', input(p.caption, function (v) { p.caption = v; changed(); }, { maxlength: B.MAX.line }))),
            el('div', { cls: 'tb-itemtools' }, btn('✕', 'icon', function () { pics.splice(i, 1); changed(); redraw(); }, { 'aria-label': 'Remove photo ' + (i + 1) }))));
        });
        var file = el('input', { type: 'file', accept: 'image/*', multiple: true, on: { change: function (e) {
          var room = B.MAX.slots - pics.length, all = [].slice.call(e.target.files || []);
          if (all.length > room) say('One photo block holds ' + B.MAX.slots + ' photos, so ' + (all.length - room) + ' weren’t added.', true);
          Promise.all(all.slice(0, room).map(function (f) { return readPhoto(f).then(function (src) { pics.push({ src: src, caption: '' }); }, function () { say('“' + f.name + '” isn’t a picture this browser can open.', true); }); }))
            .then(function () { changed(); redraw(); });
        } } });
        box.appendChild(el('label', { cls: 'tb-btn tb-filebtn' }, 'Add photos', file));
      })();
      return box;
    }
    function ready() {
      drawNow();
      var bad = stops();
      if (bad.length) { say(bad[0].message, true); return ''; }
      var html = pageHtml({ answers: S.answers });
      if (B.byteLength(html) > B.MAX_HTML_BYTES) { say('That’s too many photos for one page. Take a few out.', true); return ''; }
      return html;
    }
    function fileIt() {
      if (S.busy) return;
      if (!S.customer) { say('Pick a customer first, so it has somewhere to go.', true); if (custSearch) custSearch.focus(); return; }
      var html = ready(); if (!html) return;
      var name = B.buildDetails({ customer: S.customer })['customer name'];
      S.busy = true; say('Saving…');
      store.file(S.customer, html, { templateId: S.cur.id || '', basedOn: S.cur.basedOn || '', name: S.cur.name, customerName: name, filename: B.fileName(S.cur.name, name, store.ymd()) }).then(function (r) {
        S.busy = false; S.typed = false; S.filed = r || {}; say('');
        filedBox.textContent = '';
        filedBox.appendChild(el('p', { text: 'Saved on ' + (name || 'the customer') + '’s Documents tab. Nothing was sent.' }));
        if (r && r.href) filedBox.appendChild(el('a', { cls: 'tb-btn', href: r.href, text: 'Open their Documents' }));
      }).catch(function (e) { S.busy = false; say(errText(e, 'Couldn’t save it to the customer. What you typed is still here, so try again.'), true); });
    }
    function fill() {
      problemBox = el('div', { cls: 'tb-problems', role: 'status' }); savedBar = null;
      custSearch = el('input', { type: 'search', cls: 'tb-in', value: '', placeholder: 'Name or address', autocomplete: 'off', on: { input: drawCustomers } });
      custBox = el('ul', { cls: 'tb-custs' });
      answersBox = el('div', { cls: 'tb-answers' }, answerForm());
      filedBox = el('div', { cls: 'tb-filed', role: 'status' });
      var who = S.customer
        ? el('div', { cls: 'tb-chosen' }, el('strong', { text: custLabel(S.customer) }), btn('Change', 'quiet', function () { S.customer = null; go('fill'); }))
        : el('div', {}, field('Customer', custSearch, 'Or skip this and type everything in.'), custBox);
      var panes = { edit: el('div', { cls: 'tb-pane', role: 'tabpanel' }, who, answersBox), page: el('div', { cls: 'tb-pane tb-pagepane', role: 'tabpanel' }, newFrame()) };
      var t = tabs([['edit', 'Fill it in', 'phone'], ['page', 'See the page', 'phone']], panes);
      view.appendChild(el('div', { cls: 'tb-bar' }, btn('← Templates', 'quiet', function () { leave(function () { say(''); go('library'); }); }), el('h2', { text: S.cur.name || 'Fill it in' }),
        el('div', { cls: 'tb-row' }, btn('Print or save PDF', '', function () { var h = ready(); if (h) { say(''); printHtml(h); } }), store.fileable && btn('Save to customer', 'main', fileIt))));
      view.appendChild(problemBox); view.appendChild(filedBox);
      view.appendChild(el('div', { cls: 'tb-split' }, el('div', { cls: 'tb-left' }, t.bar, panes.edit), panes.page));
      drawCustomers(); t.show('edit'); drawNow(); drawProblems();
    }

    if (root.addEventListener) {
      root.addEventListener('beforeunload', function (e) { if (unsaved()) { e.preventDefault(); e.returnValue = ''; } });
      root.addEventListener('popstate', onBack);
    }

    say('Loading your templates…');
    return store.load().then(function (r) {
      S.templates = (r && r.templates || []).map(function (t) { return Object.assign(B.sanitizeTemplate(t), { id: t.id, updatedText: t.updatedText || '' }); });
      S.looks = (r && r.looks || []).map(function (l) { return { id: l.id, name: String(l.name || 'Look').slice(0, 60), look: B.sanitizeLook(l.look) }; });
      say(''); go('library');
    }).catch(function () {
      // The formats still work with nothing saved; say so instead of showing an empty page.
      say('Couldn’t load your saved templates. Reload to try again.', true); go('library');
    }).then(function () { return { state: S, openEdit: openEdit, openFill: openFill }; });
  }

  root.NBDTemplateBuilderUI = { mount: mount };
})(typeof window !== 'undefined' ? window : globalThis);

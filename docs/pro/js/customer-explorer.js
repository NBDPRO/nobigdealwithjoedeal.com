/**
 * customer-explorer.js: File Explorer, the customer page one folder at a time (J-132, flag customerFileExplorer, off;
 * 2026-12-30). js/customer-view-switch.js fetches it and calls enter() and exit(). Look: css/customer-explorer.css.
 *
 * It is a way of SHOWING the page, not a second page. Every panel stays where customer.html put it, with the scripts
 * that fill it, and the screen shows the ones that belong to the open section and hides the rest. So each Classic
 * tool still works here, a panel a later change adds turns up in Overview by itself, and leaving puts everything back.
 * Nothing here reads or writes a customer record.
 *
 *   - All Files, Shared on Portal, Needs Action and the folders under Documents are lists of files, with a preview
 *     beside them: js/customer-explorer-files.js, fetched when the look opens.
 *   - Desktop: folders on the left, the open one beside them. Phone: a row of the main ones that stays at the top, and
 *     a Folders drawer with all of them.
 *   - The open section is in the address (?folder=photos), so reload, Back and Forward keep it, with the scroll spot.
 *   - Anything on the page that used to scroll to a section (a checklist's link, "See all templates", a payment link)
 *     opens that section first: reveal().
 *
 * window.NBDCustomerExplorer = { enter, exit, open, current }. The map below is pure and exported for
 * tests/customer-file-explorer-2026-12-30.test.js; the screen is walked by customer-file-explorer-ui-2026-12-30.test.js.
 */
(function () {
  'use strict';

  // One entry a section. `tab`: whole blocks of the page. `sel`: panels inside Overview. `count`: the page's own badge
  // or panel title that already carries the number. `dup`: Overview's short copy of a section, never shown twice.
  // `also`: a panel of another section that belongs here too (the timeline sits in the tasks panel).
  // `list`: a list of files, drawn and counted by customer-explorer-files.js. `in`: the folder it sits under.
  var SECTIONS = [
    { id: 'all', label: 'All Files', icon: 'docs', group: 'views', list: 1 },
    { id: 'portal', label: 'Shared on Portal', icon: 'externalLink', group: 'views', list: 1 },
    { id: 'action', label: 'Needs Action', icon: 'alert', group: 'views', list: 1 },
    { id: 'documents', label: 'Documents', icon: 'folder', group: 'files', list: 1, dup: '.cpo-files', pill: 1 },
    { id: 'docs-internal', label: 'Internal', icon: 'lock', group: 'files', in: 'documents', list: 1 },
    { id: 'docs-shared', label: 'Shared', icon: 'user', group: 'files', in: 'documents', list: 1 },
    { id: 'docs-reports', label: 'Reports', icon: 'clipboard', group: 'files', in: 'documents', list: 1 },
    { id: 'docs-notes', label: 'Notes', icon: 'note', group: 'files', in: 'documents', list: 1 },
    { id: 'docs-tools', label: 'Templates & Signing', icon: 'edit', group: 'files', in: 'documents', tab: '#documentsTab' },
    { id: 'photos', label: 'Photos', icon: 'camera', group: 'files', list: 1, dup: '.cpo-photos', pill: 1 },
    { id: 'photos-shared', label: 'Shared Portal Set', icon: 'photos', group: 'files', in: 'photos', list: 1 },
    { id: 'photos-tools', label: 'Edit & Sort', icon: 'edit', group: 'files', in: 'photos', tab: '#photosTab' },
    { id: 'calls', label: 'Calls', icon: 'phone', group: 'files', list: 1, pill: 1 },
    { id: 'recordings', label: 'Recordings', icon: 'target', group: 'files', in: 'calls', list: 1 },
    { id: 'transcripts', label: 'Transcripts', icon: 'note', group: 'files', in: 'calls', list: 1 },
    { id: 'calls-tools', label: 'Texts & Call Actions', icon: 'edit', group: 'files', in: 'calls', tab: '#callsTab' },
    { id: 'calls-record', label: 'Record or Upload', icon: 'plus', group: 'files', in: 'calls', tab: '#voiceTab' },
    { id: 'timeline', label: 'Activity Timeline', icon: 'clock', group: 'files', tab: '#timelineTab', also: '.cpo-tasks' },
    { id: 'overview', label: 'Overview', icon: 'home', group: 'customer', pill: 1 },
    { id: 'tasks', label: 'Tasks', icon: 'check', group: 'customer', sel: '.cpo-tasks', count: '#navCountTasks', pill: 1 },
    { id: 'notes', label: 'Add a Note', icon: 'plus', group: 'customer', sel: '.cpo-notes', pill: 1 },
    { id: 'estimates', label: 'Estimates', icon: 'estimates', group: 'customer', sel: '.cpo-estimates', count: '#estimatesPanelTitle', pill: 1 },
    { id: 'invoices', label: 'Invoices & Payments', icon: 'dollar', group: 'customer', sel: '#invoicesPanel, #stripePaymentsPanel', count: '#invoicesPanelTitle', pill: 1 },
    { id: 'insurance', label: 'Insurance', icon: 'shield', group: 'customer', sel: '#insurancePanel, #insuranceClaimWorkflow, #warrantyClaimPanel', none: 'No insurance details on this job.' },
    { id: 'production', label: 'Production', icon: 'tool', group: 'customer', sel: '#productionPanel, #checklistPanel, #closeoutPanel', none: 'Nothing in production for this job yet.' },
    { id: 'numbers', label: 'Numbers & Profit', icon: 'chart', group: 'customer', sel: '#numbersPanel, #profitPanel, #financePanel', none: 'No numbers on this job yet.' },
    { id: 'messages', label: 'Messages', icon: 'email', group: 'customer', tab: '#messagesTab, #conversationTab', count: '#msgUnreadBadge' },
    { id: 'contact', label: 'Contact', icon: 'user', group: 'customer', tab: '#contactTab' }
  ];
  var GROUPS = [['views', 'Quick views'], ['files', 'Customer folders'], ['customer', 'This customer']];
  var START = 'overview', PARAM = 'folder', PHONE = 820;

  // The customer's own folders sit under Documents as f-<id>. Their names arrive after the frame (customer-explorer-files.js).
  var OWN = /^f-[A-Za-z0-9]{1,40}$/, own = [];
  function ownSection(id, label) { return { id: id, label: label || 'Folder', icon: 'folder', group: 'files', in: 'documents', list: 1, own: 1 }; }
  function find(id) {
    var i;
    for (i = 0; i < SECTIONS.length; i++) if (SECTIONS[i].id === id) return SECTIONS[i];
    for (i = 0; i < own.length; i++) if (own[i].id === id) return own[i];
    return OWN.test(id || '') ? ownSection(id) : null;
  }
  /** Pure over anything with matches(): which section a block of the page belongs to. Unknown blocks go to Overview. */
  function homeOf(el) {
    for (var i = 0; i < SECTIONS.length; i++) {
      var s = SECTIONS[i];
      if (s.tab && el.matches(s.tab)) return { id: s.id };
      if (s.sel && el.matches(s.sel)) return { id: s.id };
      if (s.dup && el.matches(s.dup)) return { id: s.id, dup: true };
    }
    return { id: START };
  }
  /** Pure: the other section this block shows in, or ''. */
  function alsoIn(el) { var s = SECTIONS.filter(function (x) { return x.also && el.matches(x.also); })[0]; return s ? s.id : ''; }
  /** Pure: the section an address asks for, or null. */
  function sectionFrom(search) {
    var m = new RegExp('[?&]' + PARAM + '=([A-Za-z0-9-]+)').exec(String(search || ''));
    return m && find(m[1]) ? m[1] : null;
  }
  /** Pure: the same address with the section in it (none for null), every other part kept as it was. */
  function searchWith(search, id) {
    var rest = String(search || '').replace(/^\?/, '').split('&').filter(function (p) { return p && p.split('=')[0] !== PARAM; });
    if (id) rest.push(PARAM + '=' + id);
    return rest.length ? '?' + rest.join('&') : '';
  }
  /** Pure: the number a badge ("16", "99+") or a panel title ("Notes (4)") shows, as text; '' for none. */
  function countText(text, isTitle) {
    var m = (isTitle ? /\((\d+\+?)\)\s*$/ : /^\s*(\d+\+?)\s*$/).exec(String(text || ''));
    return m && m[1] !== '0' ? m[1] : '';
  }
  /** "2026-12-31" the way people say it; anything else as it is. */
  function dayText(t) {
    var m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(String(t || ''));
    return m ? new Date(+m[1], m[2] - 1, +m[3]).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: +m[1] === new Date().getFullYear() ? undefined : 'numeric' }) : String(t || '');
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { SECTIONS: SECTIONS, homeOf: homeOf, alsoIn: alsoIn, sectionFrom: sectionFrom, searchWith: searchWith, countText: countText, dayText: dayText };
  if (typeof window === 'undefined' || typeof document === 'undefined' || window.NBDCustomerExplorer) return;

  var w = window, d = document, root = d.documentElement;
  var FILES = '/pro/js/customer-explorer-files.js?v=1';
  var on = false, cur = START, spots = {}, ui = null, off = [], paintTimer = 0, nativeSIV = null, asking = false, drawer = false, before = null;

  function $(id) { return d.getElementById(id); }
  function all(sel, from) { return Array.prototype.slice.call((from || d).querySelectorAll(sel)); }
  function ico(name) { return typeof w.nbdIcon === 'function' ? w.nbdIcon(name, 18) : ''; }
  function phone() { return w.innerWidth <= PHONE; }
  function listen(t, ev, fn, opt) { t.addEventListener(ev, fn, opt); off.push(function () { t.removeEventListener(ev, fn, opt); }); }
  function watch(el, opts, fn) {
    if (!el || !w.MutationObserver) return;
    var m = new MutationObserver(fn);
    m.observe(el, opts);
    off.push(function () { m.disconnect(); });
  }
  function make(tag, id, cls) { var e = d.createElement(tag); if (id) e.id = id; if (cls) e.className = cls; return e; }

  // ── what belongs where ────────────────────────────────────────────────
  function mine(el) { return el.id && el.id.indexOf('cfe') === 0; }
  /** Every block the screen can show, each with its section. Overview's panels one by one, everything else whole. */
  function blocks() {
    var out = [], box = ui.box, ov = $('overviewTab');
    Array.prototype.forEach.call(box.children, function (el) {
      if (mine(el) || el.id === 'cvsBox') return;
      if (el === ov) return;
      if (el.id === 'tabBar') { out.push({ el: el, id: '' }); return; }
      var h = homeOf(el);
      out.push({ el: el, id: h.id, dup: h.dup });
    });
    all('#overviewTab > .ui-page > *').forEach(function (el) {
      if (!el.classList.contains('content-grid')) { out.push({ el: el, id: homeOf(el).id }); return; }
      all(':scope > div', el).forEach(function (col) {
        Array.prototype.forEach.call(col.children, function (p) { var h = homeOf(p); out.push({ el: p, id: h.id, dup: h.dup, also: alsoIn(p) }); });
      });
    });
    return out;
  }
  function paint() {
    if (!on) return;
    var ov = $('overviewTab'), inOv = false, shown = [];
    blocks().forEach(function (b) {
      var yes = (b.id === cur || b.also === cur) && !b.dup;
      b.el.classList.toggle('cfe-off', !yes);
      if (!yes) return;
      shown.push(b.el);
      if (ov && ov.contains(b.el)) inOv = true;
    });
    if (ov) ov.classList.toggle('cfe-off', !inOv);
    // A panel that fits only some jobs (insurance, financing) hides itself; say so instead of a blank screen.
    var s = find(cur), F = w.NBDExplorerFiles, blank = !s.list && !shown.some(function (el) { return el.offsetHeight > 4; });
    ui.none.hidden = !(blank && s.none);
    ui.none.textContent = blank && s.none ? s.none : '';
    ui.files.hidden = !s.list;
    if (F) F.show(s.list ? cur : '');
  }
  function paintSoon() { if (!paintTimer) paintTimer = setTimeout(function () { paintTimer = 0; paint(); }, 60); }

  // ── the frame ─────────────────────────────────────────────────────────
  function href(id) { return w.location.pathname + searchWith(w.location.search, id); }
  function link(s, cls) {
    var a = make('a', '', cls);
    a.href = href(s.id);
    a.setAttribute('data-cfe', s.id);
    a.innerHTML = '<span class="cfe-ico">' + ico(s.icon) + '</span><span class="cfe-lab"></span><span class="cfe-n" data-cfe-n="' + s.id + '" hidden></span>';
    a.querySelector('.cfe-lab').textContent = s.label;
    return a;
  }
  function build() {
    var box = d.querySelector('.container');
    if (!box) return null;
    var bar = make('div', 'cfeBar', 'cfe-bar'), tree = make('nav', 'cfeTree', 'cfe-tree'), pills = make('nav', 'cfePills', 'cfe-pills');
    var head = make('div', 'cfeHead', 'cfe-head'), none = make('p', 'cfeNone', 'cfe-none'), files = make('div', 'cfeFiles', 'cfe-files'), shade = make('div', 'cfeShade', 'cfe-shade');
    bar.innerHTML = '<a class="cfe-back" href="/pro/dashboard" aria-label="Back to Dashboard">' + ico('arrowLeft') + '</a>'
      + '<div class="cfe-who"><div class="cfe-line1"><h1 class="cfe-name" data-cfe-copy="customerName"></h1><span class="ui-badge" data-cfe-copy="customerStage"></span>'
      + '<span class="cfe-alert" data-cfe-copy="cancelWindowChip" hidden></span><span class="cfe-alert is-bad" data-cfe-copy="cancelPacketFlag" hidden></span></div>'
      + '<div class="cfe-line2"><span data-cfe-copy="customerAddress"></span>'
      + '<span class="cfe-fact" hidden>Job value <b class="ui-num" data-cfe-copy="infoJobValue"></b></span>'
      + '<span class="cfe-fact" hidden>Owed <b class="ui-num" data-cfe-copy="owed"></b></span>'
      + '<span class="cfe-fact" hidden>Follow up <b data-cfe-copy="infoFollowUp"></b></span></div></div>'
      + '<div class="cfe-tools"><span class="cfe-slot"></span>'
      + '<a class="btn btn-ghost cfe-tool" data-cfe-nav target="_blank" rel="noopener noreferrer" hidden>' + ico('pin') + '<span>Directions</span></a>'
      + '<button type="button" class="btn btn-ghost cfe-tool" data-cfe-share>' + ico('externalLink') + '<span>Portal link</span></button>'
      + '<details class="cfe-up"><summary class="btn btn-orange cfe-tool">' + ico('upload') + '<span>Upload</span></summary><div class="cfe-menu">'
      + '<button type="button" class="cfe-item" data-action="openUploadModal">Photos</button>'
      + '<button type="button" class="cfe-item" data-action="openDocUploadModal">Documents</button></div></details></div>';
    tree.setAttribute('aria-label', 'Folders and sections');
    tree.innerHTML = '<div class="cfe-tree-top"><span class="ui-heading">Folders</span><button type="button" class="cfe-x" data-cfe-close aria-label="Close folders">' + ico('close') + '</button></div>';
    GROUPS.forEach(function (g) {
      var h = make('h2', 'cfeG-' + g[0], 'cfe-gh'), ul = make('ul', '', 'cfe-ul');
      h.textContent = g[1];
      ul.setAttribute('aria-labelledby', h.id);
      SECTIONS.forEach(function (s) {
        if (s.group !== g[0]) return;
        var li = make('li');
        li.appendChild(link(s, 'cfe-row' + (s.in ? ' cfe-sub' : '')));
        ul.appendChild(li);
      });
      tree.appendChild(h);
      tree.appendChild(ul);
    });
    pills.setAttribute('aria-label', 'Main folders');
    pills.innerHTML = '<button type="button" class="ui-chip cfe-pill" data-cfe-drawer aria-haspopup="dialog" aria-expanded="false">' + ico('menu') + '<span>Folders</span></button>';
    [find(START)].concat(SECTIONS.filter(function (s) { return s.pill && s.id !== START; })).forEach(function (s) { pills.appendChild(link(s, 'ui-chip cfe-pill')); });
    head.innerHTML = '<p class="cfe-crumb"><span data-cfe-copy="customerName"></span><span aria-hidden="true"> › </span><span class="cfe-group"></span></p>'
      + '<h2 class="cfe-title" tabindex="-1"></h2><div class="cfe-acts"></div>';
    none.hidden = files.hidden = true;
    shade.setAttribute('data-cfe-close', '');
    box.insertBefore(files, box.firstChild);
    box.insertBefore(none, files);
    box.insertBefore(head, none);
    box.insertBefore(pills, head);
    box.insertBefore(tree, pills);
    box.insertBefore(bar, tree);
    d.body.appendChild(shade);
    return { box: box, bar: bar, tree: tree, pills: pills, head: head, none: none, files: files, shade: shade };
  }

  // The bar repeats what the page already worked out, so there is one place each fact comes from.
  function owedText() {
    var hit = all('#invoiceList .payment-summary .summary-item').filter(function (x) { return /total owed/i.test(x.textContent || ''); })[0];
    var v = hit && hit.querySelector('.summary-value');
    var t = v ? v.textContent.trim() : '';
    return /[1-9]/.test(t) ? t : '';
  }
  function seen(id) {
    var el = $(id);
    if (!el || el.hidden || el.style.display === 'none') return '';
    var t = String(el.textContent || '').replace(/\s+/g, ' ').trim();
    return t === '—' ? '' : t;
  }
  function facts() {
    all('[data-cfe-copy]').forEach(function (el) {
      var id = el.getAttribute('data-cfe-copy'), t = id === 'owed' ? owedText() : id === 'infoFollowUp' ? dayText(seen(id)) : seen(id);
      if (el.textContent !== t) el.textContent = t;
      var wrap = el.closest('.cfe-fact');
      if (wrap) wrap.hidden = !t;
      else if (el.classList.contains('cfe-alert')) el.hidden = !t;
    });
    var nav = d.querySelector('#roofActionRow [data-roof="navigate"]'), go = ui.bar.querySelector('[data-cfe-nav]');
    var to = nav && !nav.hidden ? nav.getAttribute('href') : '';
    go.hidden = !to || to === '#';
    if (!go.hidden) go.setAttribute('href', to);
    var lists = w.NBDExplorerFiles ? w.NBDExplorerFiles.counts() : {};
    folders();
    SECTIONS.concat(own).forEach(function (s) {
      if (!s.count && !s.list) return;
      var from = s.count && d.querySelector(s.count), t = lists[s.id] ? String(lists[s.id]) : '';
      if (from && from.style.display !== 'none') t = countText(from.textContent, /Title$/.test(s.count));
      all('[data-cfe-n="' + s.id + '"]').forEach(function (n) { n.textContent = t; n.hidden = !t; });
    });
  }
  /** The customer's own folders, after the standard ones, and the button that adds one. */
  function folders() {
    var F = w.NBDExplorerFiles, list = F ? F.folders() : [], after = ui.tree.querySelector('[data-cfe="docs-notes"]').parentNode;
    var sign = JSON.stringify([list, !!F && F.canFile()]);
    if (sign === folders.sign) return;
    folders.sign = sign;
    own = list.map(function (f) { return ownSection(f.id, f.label); });
    var held = ui.tree.contains(d.activeElement) && d.activeElement.getAttribute('data-cfe');
    all('.cfe-own', ui.tree).forEach(function (li) { li.remove(); });
    own.map(function (s) { return link(s, 'cfe-row cfe-sub'); }).concat(F && F.canFile() ? [make('button', '', 'cfe-row cfe-sub cfe-new')] : []).forEach(function (el) {
      var li = make('li', '', 'cfe-own');
      if (el.tagName === 'BUTTON') { el.type = 'button'; el.innerHTML = '<span class="cfe-ico">' + ico('plus') + '</span><span class="cfe-lab">New folder</span>'; }
      li.appendChild(el);
      after.parentNode.insertBefore(li, after.nextSibling);
      after = li;
    });
    if (held) { var back = ui.tree.querySelector('[data-cfe="' + held + '"]'); if (back) back.focus({ preventScroll: true }); }
    if (F && F.ready() && OWN.test(cur) && !own.some(function (s) { return s.id === cur; })) open('documents', { push: false });
    names();
  }
  var factTimer = 0;
  function factsSoon() { if (!factTimer) factTimer = setTimeout(function () { factTimer = 0; if (on) facts(); }, 80); }

  function measure() {
    if (!on) return;
    var pinned = phone() ? ui.pills : ui.bar;
    root.style.setProperty('--cfe-pin', pinned.offsetHeight + 'px');
    ui.tree.inert = phone() && !drawer;
    if (!phone() && drawer) shut();
  }

  function names() {
    var s = find(cur);
    ui.head.querySelector('.cfe-title').textContent = s.label;
    ui.head.querySelector('.cfe-group').textContent = (s.in ? find(s.in).label : GROUPS.filter(function (g) { return g[0] === s.group; })[0][1]);
    ui.head.querySelector('.cfe-acts').innerHTML = cur === 'docs-notes' ? '<button type="button" class="btn btn-ghost" data-cfe-go="notes">Add a note</button>'
      : s.own ? (w.NBDExplorerFiles && w.NBDExplorerFiles.canFile() ? '<button type="button" class="btn btn-ghost" data-cfe-rename>Rename folder</button>' : '')
      : cur === 'photos' ? '<button type="button" class="btn btn-ghost" data-action="openUploadModal">Upload photos</button>'
      : cur === 'documents' || s.in === 'documents' && s.list ? '<button type="button" class="btn btn-ghost" data-action="openDocCreateModal">Create document</button>' : '';
    all('[data-cfe]').forEach(function (a) {
      var is = a.getAttribute('data-cfe') === cur;
      if (is) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
      a.classList.toggle('is-on', is);
      a.setAttribute('href', href(a.getAttribute('data-cfe')));
      if (is && a.classList.contains('cfe-pill') && phone()) {
        var p = ui.pills, x = a.offsetLeft - (p.clientWidth - a.offsetWidth) / 2;
        p.scrollLeft = Math.max(0, x);
      }
    });
    root.setAttribute('data-cfe-open', cur);
  }

  // ── opening one ───────────────────────────────────────────────────────
  function top() { return Math.round((phone() ? ui.pills : ui.bar).parentNode.getBoundingClientRect().top + w.scrollY + (phone() ? ui.bar.offsetHeight : 0)); }
  function state(id, extra) { return Object.assign({}, w.history.state || {}, { cfe: id, cfeY: Math.round(w.scrollY), cfeDrawer: false, cfeFile: '' }, extra || {}); }
  /**
   * how.push false: the address already says it (Back, Forward, first paint). how.y: where to land. A section opened
   * before comes back where it was left; a new one starts at its top without pulling the customer's name off screen.
   */
  function open(id, how) {
    if (!on || !find(id)) return;
    how = how || {};
    var same = id === cur, y = w.scrollY, wasDrawer = drawer;
    if (!same) spots[cur] = y;
    if (!same || how.first) {
      if (how.push !== false) {
        if (wasDrawer) w.history.replaceState(state(id), '', href(id));
        else { w.history.replaceState(state(cur), '', w.location.href); w.history.pushState(state(id), '', href(id)); }
      }
      cur = id;
      names();
      paint();
      // On a phone the page folds its long panels; opening the section IS asking for them. The 22 templates stay folded.
      blocks().forEach(function (b) {
        if (b.id !== cur) return;
        (b.el.matches('details.cpo-fold') ? [b.el] : all('details.cpo-fold', b.el)).forEach(function (f) { if (f.id !== 'docTemplatesFold') f.open = true; });
      });
      var to = how.y != null ? how.y : spots[id] != null ? spots[id] : Math.min(y, top());
      if (!how.stay) w.scrollTo(0, to);
    } else if (wasDrawer && how.push !== false) { w.history.back(); }
    if (wasDrawer) shut();
    if (how.focus) ui.head.querySelector('.cfe-title').focus({ preventScroll: true });
  }

  /** The section holding this part of the page. "Go to Photos" means the photos, not the tools that sort them. */
  function placeOf(el) {
    var hit = el && ui.box.contains(el) ? blocks().filter(function (b) { return b.id && b.el.contains(el); })[0] : null;
    return !hit ? null : hit.el === el && find(hit.id).in || hit.id;
  }
  /** Opened if it is not. True when it had to be. */
  function reveal(el) {
    if (!on || !el) return false;
    var id = placeOf(el);
    if (!id || id === cur || blocks().some(function (b) { return b.also === cur && b.el.contains(el); })) return false;
    open(id, { stay: true });
    return true;
  }

  // ── the phone's folder drawer ─────────────────────────────────────────
  function openDrawer() {
    if (drawer) return;
    w.history.replaceState(state(cur), '', w.location.href);
    w.history.pushState(state(cur, { cfeDrawer: true }), '', w.location.href);
    drawer = true;
    before = d.activeElement;
    root.classList.add('cfe-drawer');
    ui.tree.inert = false;
    ui.tree.setAttribute('role', 'dialog');
    ui.tree.setAttribute('aria-modal', 'true');
    ui.pills.querySelector('[data-cfe-drawer]').setAttribute('aria-expanded', 'true');
    var a = ui.tree.querySelector('[aria-current]') || ui.tree.querySelector('a');
    if (a) a.focus({ preventScroll: true });
  }
  function shut() {
    if (!drawer) return;
    drawer = false;
    root.classList.remove('cfe-drawer');
    ui.tree.removeAttribute('role');
    ui.tree.removeAttribute('aria-modal');
    ui.tree.inert = phone();
    ui.pills.querySelector('[data-cfe-drawer]').setAttribute('aria-expanded', 'false');
    if (before && before.focus && d.contains(before)) before.focus({ preventScroll: true });
    before = null;
  }

  // ── hands ─────────────────────────────────────────────────────────────
  function onClick(e) {
    var t = e.target;
    if (!t || !t.closest) return;
    var up = ui.bar.querySelector('.cfe-up');
    if (up.open && (!up.contains(t) || t.closest('.cfe-item'))) up.open = false;
    if (t.closest('[data-cfe-drawer]')) { openDrawer(); return; }
    if (t.closest('[data-cfe-close]')) { if (drawer) w.history.back(); return; }
    if (t.closest('.cfe-new')) { w.NBDExplorerFiles.newFolder().then(function (id) { if (id) open('f-' + id); }); return; }
    if (t.closest('[data-cfe-rename]')) { w.NBDExplorerFiles.rename(cur); return; }
    var go = t.closest('[data-cfe-go]');
    if (go) { open(go.getAttribute('data-cfe-go'), { focus: e.detail === 0 }); return; }
    if (t.closest('[data-cfe-share]')) {      // the page's own sharing panel, with its own rules
      var p = $('gallerySharePanel');
      if (p && p.style.display === 'none' && typeof w.openGallerySharePanel === 'function') w.openGallerySharePanel();
      open('overview', { stay: true });
      if (p) nativeSIV.call(p, { block: 'center' });
      return;
    }
    var a = t.closest('a[data-cfe]');
    if (a) {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;   // a new tab opens on that folder
      e.preventDefault();
      open(a.getAttribute('data-cfe'), { focus: e.detail === 0 });
      return;
    }
    var j = t.closest('a[href^="#"]'), el = j && j.getAttribute('href').length > 1 ? $(decodeURIComponent(j.getAttribute('href').slice(1))) : null;
    if (el && ui.box.contains(el)) {
      e.preventDefault();
      reveal(el);
      if (!el.classList.contains('tab-content')) nativeSIV.call(el, { block: 'start' });
    }
  }
  function onKey(e) {
    var up = ui.bar.querySelector('.cfe-up');
    if (e.key === 'Escape') {
      if ($('nbd-dialog')) return;               // a question is on top; it answers this key itself
      if (up.open) { up.open = false; up.querySelector('summary').focus(); return; }
      if (drawer) { e.preventDefault(); w.history.back(); }
      return;
    }
    if (!ui.tree.contains(e.target)) return;
    var rows = all('.cfe-row', ui.tree), i = rows.indexOf(e.target);
    var to = e.key === 'ArrowDown' ? i + 1 : e.key === 'ArrowUp' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? rows.length - 1 : null;
    if (to !== null && i > -1 && rows[to]) { e.preventDefault(); rows[to].focus(); return; }
    if (drawer && e.key === 'Tab') {
      var x = ui.tree.querySelector('.cfe-x'), last = rows[rows.length - 1];
      if (e.shiftKey && e.target === x) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && e.target === last) { e.preventDefault(); x.focus(); }
    }
  }
  function onPop(e) {
    var s = e.state || {};
    if (drawer && !s.cfeDrawer) { shut(); if (s.cfe === cur) return; }
    if (w.NBDExplorerFiles && w.NBDExplorerFiles.pop(s) && s.cfe === cur) return;
    var hash = w.location.hash, el = hash.length > 1 ? $(hash.slice(1)) : null;
    if (!s.cfe && el && reveal(el)) return;
    open(find(s.cfe) ? s.cfe : sectionFrom(w.location.search) || START, { push: false, y: s.cfeY });
  }

  // ── in and out ────────────────────────────────────────────────────────
  function enter(box) {
    if (on) return;
    ui = build();
    if (!ui) return;
    on = true;
    spots = {};
    ui.bar.querySelector('.cfe-slot').appendChild(box);
    root.classList.add('cfe');
    nativeSIV = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function () { try { reveal(this); } catch (e) { /* the scroll still happens */ } return nativeSIV.apply(this, arguments); };
    try { w.history.scrollRestoration = 'manual'; } catch (e) { /* old browser */ }
    listen(d, 'click', hold, true);
    listen(d, 'click', onClick);
    listen(d, 'keydown', onKey);
    listen(w, 'popstate', onPop);
    listen(w, 'resize', measure);
    watch(ui.box, { childList: true }, paintSoon);
    all('#overviewTab, #overviewTab > .ui-page, #overviewTab .content-grid > div').forEach(function (el) { watch(el, { childList: true }, paintSoon); });
    watch($('overviewTab'), { subtree: true, attributes: true, attributeFilter: ['style', 'hidden'] }, paintSoon);
    all('.customer-meta, #tabBar, #roofActionRow, #invoiceList').concat([$('customerName'), $('infoJobValue'), $('infoFollowUp'), $('notesPanelTitle'), $('estimatesPanelTitle'), $('invoicesPanelTitle')])
      .forEach(function (el) { watch(el, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['style', 'hidden', 'href'] }, factsSoon); });
    if (w.ResizeObserver) { var ro = new ResizeObserver(measure); ro.observe(ui.bar); ro.observe(ui.pills); off.push(function () { ro.disconnect(); }); }
    facts();
    measure();
    var st = w.history.state || {}, id = placeOf(w.location.hash.length > 1 ? $(w.location.hash.slice(1)) : null) || sectionFrom(w.location.search) || START;
    open(id, { push: false, first: true, y: st.cfe === id ? st.cfeY || 0 : 0 });
    w.history.replaceState(state(id), '', href(id) + w.location.hash);
    lists();
  }
  /** The question before a share comes with the file lists. Until they are here, a share button waits instead of sharing unasked. */
  function hold(e) {
    if (asking || !e.target.closest || !e.target.closest('[data-doc-homeowner-share], [data-doc-share], [data-action="toggleHomeownerShare"]')) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (w.showToast) w.showToast('File Explorer is still loading. Try again in a moment, or use Classic Scroll.', 'info');
  }
  /** The file lists. They need nothing from the page to open, so the frame does not wait for them. */
  function lists() {
    var mine = ui;
    asking = false;
    Promise.resolve(w.NBDExplorerFiles || w.ScriptLoader.load(FILES)).then(function () {
      if (!on || ui !== mine) return;
      w.NBDExplorerFiles.mount(ui.files, {
        changed: factsSoon, name: function () { return find(cur).label; }, open: function (id) { open(id); }, back: function () { w.history.back(); },
        push: function (key) { w.history.replaceState(state(cur), '', w.location.href); w.history.pushState(state(cur, { cfeFile: key }), '', w.location.href); }
      });
      asking = true;
      paint();
    }).catch(function () {
      if (!on || ui !== mine) return;
      ui.files.textContent = 'The file lists didn’t load. Check your connection and reload the page.';
    });
  }
  function exit() {
    if (!on) return;
    shut();
    if (w.NBDExplorerFiles) w.NBDExplorerFiles.unmount();
    on = false;
    clearTimeout(paintTimer); clearTimeout(factTimer);
    paintTimer = factTimer = 0;
    off.forEach(function (f) { f(); });
    off = [];
    Element.prototype.scrollIntoView = nativeSIV;
    all('.cfe-off').forEach(function (el) { el.classList.remove('cfe-off'); });
    [ui.bar, ui.tree, ui.pills, ui.head, ui.none, ui.files, ui.shade].forEach(function (el) { el.remove(); });
    root.classList.remove('cfe');
    root.removeAttribute('data-cfe-open');
    root.style.removeProperty('--cfe-pin');
    try { w.history.scrollRestoration = 'auto'; } catch (e) { /* old browser */ }
    w.history.replaceState(null, '', w.location.pathname + searchWith(w.location.search, null) + w.location.hash);
    cur = START;
    own = [];
    folders.sign = '';
    w.scrollTo(0, 0);
  }

  w.NBDCustomerExplorer = { enter: enter, exit: exit, open: function (id) { open(id); }, current: function () { return on ? cur : null; } };
})();

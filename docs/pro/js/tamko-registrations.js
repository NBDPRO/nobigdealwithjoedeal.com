/**
 * tamko-registrations.js: the TAMKO registration tracker (flag tamkoRegistrations, J-090, 2026-12-28).
 *
 * TAMKO requires each Shield warranty, HailGuard's included, to be registered within 90 days after the
 * installation is complete; it takes effect only once the customer has paid in full. This screen counts the days down, says "ready to register" only when the shared
 * paid-in-full rule (ReviewEngine.paidInFullFor) says so, and counts the year's registrations.
 * The rules live in tamko-registrations-logic.js.
 *
 *   CRM board toolbar   button #tamkoRegBtn with a count, opens the list
 *   Home                #homeTamkoReg, one line, only when something needs the owner
 *   Customer page       cardHtml(lead, paid, paidKnown), drawn inside the Finished-job check (job-closeout.js)
 *
 * NOTHING IS SENT. The owner registers each roof on TAMKO's own site and types the date here. The only writes
 * are warrantyReg on that job (NBDJobs.update) and the company's own goal, year start and papers list
 * (companyProfile.tamkoRegistrations).
 *
 * Who sees it: the platform company only (this is one contractor's TAMKO program), its owner and admins only,
 * and only with the flag on. Unknown company = hidden. No inline handlers: delegated listeners.
 */
(function () {
  'use strict';
  var w = window, doc = w.document, L = w.NBDTamkoRegLogic;
  if (!L || w.NBDTamkoReg) return;

  var FLAG = 'tamkoRegistrations';
  var ROLES = ['', 'admin', 'company_admin'];
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  var overlay = null, opener = null, seen = {};
  var st = { edit: null, busy: {}, said: {}, settings: false, setSaid: '', loading: false, payFailed: false };

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }
  function today() { return L.dayOf(Date.now()); }
  function day(s) { var p = s.split('-'); return MONTHS[+p[1] - 1].slice(0, 3) + ' ' + (+p[2]) + ', ' + p[0]; }
  function flagOn() { return !!(w.NBDFlags && typeof w.NBDFlags.enabled === 'function' && w.NBDFlags.enabled(FLAG)); }
  function available() {
    var tr = w.NBDTenantRules;
    return flagOn() && !!(w._user && w._user.uid) && !!w.NBDRoofSystems && !!w.JobCloseout &&
      !!(tr && typeof tr.isPlatformTenant === 'function' && tr.isPlatformTenant() === true) &&
      ROLES.indexOf(String((w._userClaims || {}).role || '')) !== -1;
  }
  function invoices() { var R = w.NBDRevenue; return R && typeof R.cached === 'function' ? R.cached() : null; }
  function paidOf(card) {
    var RE = w.ReviewEngine, inv = invoices();
    if (!RE || typeof RE.paidInFullFor !== 'function' || !Array.isArray(inv)) return false;
    return RE.paidInFullFor(card._jobId ? Object.assign({}, card, { activeJobId: card._jobId }) : card, inv) === true;
  }
  function signedView(est) {
    var R = w.NBDCustomerEstimateRows;
    try { return R && R.hasUnsignedChanges(est) ? R.signedView(est) : est; } catch (e) { return est; }
  }
  function context(isPaid) {
    return { RS: w.NBDRoofSystems, today: today(), isFinished: w.JobCloseout.isFinishedJob, isPaid: isPaid || paidOf,
      signedView: signedView, settings: L.settingsOf(w._companyProfile) };
  }
  function view() {
    var leads = Array.isArray(w._leads) ? w._leads : [], J = w.NBDJobs;
    var v = L.build(J && typeof J.recordsFor === 'function' ? J.recordsFor(leads) : leads, Array.isArray(w._estimates) ? w._estimates : [], context());
    v.paidKnown = Array.isArray(invoices());
    return v;
  }

  // ── one roof ─────────────────────────────────────────────────────────
  function lines(r, paidKnown) {
    var out = [];
    if (r.state === 'registered') return ['Registered ' + day(r.registeredOn) + (r.finished ? '. Finished ' + day(r.finished) + '.' : '.')];
    if (r.state === 'skipped') return ['You said you are not registering this one.'];
    if (r.state === 'no_date') {
      out.push(r.finishedFrom === 'payment' ? 'Only the payment date is on file. Type the day the roof was finished.' : 'No finish date on this job. Type the day the roof was finished.');
    } else {
      out.push('Finished ' + day(r.finished) + (r.finishedFrom === 'stage' ? ', the day it moved to Install Done.' : '.'));
      out.push(r.state === 'overdue' ? 'Its 90 days ended ' + day(r.deadline) + ', ' + plural(-r.daysLeft, 'day', 'days') + ' ago.'
        : 'Register by ' + day(r.deadline) + ', ' + (r.daysLeft === 0 ? 'today.' : plural(r.daysLeft, 'day', 'days') + ' left.'));
    }
    out.push(r.paid ? 'Paid in full.' : (paidKnown ? 'Not paid in full yet.' : 'Payment not checked yet.'));
    if (r.partsShort) out.push('The quote shows ' + r.parts + ' of the ' + L.PARTS_NEEDED + ' kinds of TAMKO parts this warranty needs.');
    if (r.extra) out.push('The quote did not include this warranty. TAMKO’s public warranty lists Heritage, so ask your TAMKO rep if it counts.');
    return out;
  }
  function btn(act, r, label, main) {
    return '<button type="button" class="tr-btn' + (main ? ' tr-main' : '') + '" data-tr-act="' + act + '" data-tr-key="' + esc(r.key) + '"' + (st.busy[r.key] ? ' disabled' : '') + '>' + esc(label) + '</button>';
  }
  function acts(r) {
    var e = st.edit && st.edit.key === r.key ? st.edit.act : '';
    if (!e && r.state === 'no_date') e = 'finished';
    if (e) {
      var typed = st.edit && st.edit.day, val = typed || (e === 'register' ? today() : r.finished);
      return '<div class="tr-form"><label class="tr-lbl">' + (e === 'register' ? 'Day you registered it' : 'Day the roof was finished') +
        '<input type="date" class="tr-in" data-tr-day="' + esc(r.key) + '" max="' + today() + '" value="' + esc(val) + '"></label>' +
        btn('save-' + e, r, 'Save', true) + (r.state === 'no_date' && e === 'finished' ? btn('skip', r, 'Not registering') : btn('cancel', r, 'Cancel')) + '</div>';
    }
    if (r.state === 'registered') return btn('undo', r, 'Undo');
    if (r.state === 'skipped') return btn('track', r, 'Track it again');
    return btn('ask-register', r, r.paid ? 'Mark registered' : 'Already registered', r.state === 'ready') + btn('ask-finished', r, 'Change finish date') + btn('skip', r, 'Not registering');
  }
  function said(key) { return st.said[key] ? '<p class="tr-said" role="status">' + esc(st.said[key]) + '</p>' : ''; }
  function title(r) {
    return '<a href="/pro/customer.html?id=' + encodeURIComponent(r.leadId) + '">' + esc(r.name) + '</a>' + (r.jobTitle ? ' <span class="tr-dim">' + esc(r.jobTitle) + '</span>' : '');
  }
  function rowHtml(r, paidKnown) {
    seen[r.key] = r;
    return '<li class="tr-row tr-' + r.state + '"><div class="tr-name">' + title(r) + '<span class="tr-dim">' + esc(r.shingle) + '</span></div>' +
      '<p class="tr-text">' + lines(r, paidKnown).map(esc).join(' ') + '</p><div class="tr-acts">' + acts(r) + '</div>' + said(r.key) + '</li>';
  }

  // ── the list ─────────────────────────────────────────────────────────
  var GROUPS = [
    ['overdue', 'Past the 90 days', 'TAMKO’s warranty says it must be registered within 90 days after the installation is complete.'],
    ['no_date', 'Needs a finish date', ''],
    ['ready', 'Ready to register', 'Finished and paid in full.'],
    ['waiting', 'Waiting on final payment', 'The 90 days are already running.'],
    ['registered', 'Registered', ''],
    ['skipped', 'Not registering', '']
  ];
  function yearHtml(y, set) {
    var span = day(y.from) + ' to ' + day(y.to);
    var h = '<div class="tr-year"><div><strong class="tr-count">' + (y.goal ? y.count + ' of ' + y.goal : String(y.count)) + '</strong> registered this year ' +
      '<span class="tr-dim">' + span + '</span></div><button type="button" class="tr-btn" data-tr-act="settings" aria-expanded="' + st.settings + '">' + (y.goal ? 'Goal and papers' : 'Set your goal') + '</button></div>';
    if (y.goal) h += '<progress class="tr-bar" max="' + y.goal + '" value="' + Math.min(y.count, y.goal) + '" aria-label="Registered this year">' + y.count + '</progress>';
    if (st.settings) {
      h += '<div class="tr-set"><label class="tr-lbl">Registrations a year<input type="number" class="tr-in" id="trGoal" min="1" max="999" inputmode="numeric" value="' + (set.goal || '') + '"></label>' +
        '<label class="tr-lbl">The year starts on the 1st of<select class="tr-in" id="trMonth">' + MONTHS.map(function (m, i) { return '<option value="' + (i + 1) + '"' + (set.startMonth === i + 1 ? ' selected' : '') + '>' + m + '</option>'; }).join('') + '</select></label>' +
        '<label class="tr-lbl tr-wide">Papers to have ready, one per line<textarea class="tr-in" id="trPapers" rows="5">' + esc(set.papers.join('\n')) + '</textarea></label>' +
        '<div class="tr-acts"><button type="button" class="tr-btn tr-main" data-tr-act="save-settings">Save</button></div></div>';
    }
    if (st.setSaid) h += '<p class="tr-said" role="status">' + esc(st.setSaid) + '</p>';
    if (!st.settings && set.papers.length) h += '<details class="tr-papers"><summary>Papers to have ready</summary><ul>' + set.papers.map(function (p) { return '<li>' + esc(p) + '</li>'; }).join('') + '</ul></details>';
    return h;
  }
  function bodyHtml() {
    var v = view(), set = L.settingsOf(w._companyProfile);
    seen = {};
    var h = '<div class="tr-head"><h2 class="tr-title" id="trTitle">TAMKO warranties</h2><button type="button" class="tr-x" data-tr-act="close" aria-label="Close">×</button></div>' +
      '<p class="tr-sub">TAMKO requires each Shield warranty, including the Shield warranty for HailGuard, to be registered within 90 days after the installation is complete. The warranty takes effect only once the customer has paid in full. You register each one on TAMKO’s site, then mark it here. Nothing is sent from this screen.</p>' + yearHtml(v.year, set);
    if (!v.paidKnown) h += '<p class="tr-said" role="status">' + (st.payFailed ? 'Payments could not be read, so nothing can show as ready yet.' : 'Checking payments…') + '</p>';
    GROUPS.forEach(function (g) {
      var rows = v.rows.filter(function (r) { return r.state === g[0]; });
      if (!rows.length) return;
      var list = '<ul class="tr-list">' + rows.map(function (r) { return rowHtml(r, v.paidKnown); }).join('') + '</ul>';
      if (g[0] === 'registered' || g[0] === 'skipped') h += '<details class="tr-group"' + (rows.some(function (r) { return st.said[r.key]; }) ? ' open' : '') + '><summary>' + g[1] + ' (' + rows.length + ')</summary>' + list + '</details>';
      else h += '<section class="tr-group"><h3 class="tr-gh">' + g[1] + ' (' + rows.length + ')</h3>' + (g[2] ? '<p class="tr-dim">' + g[2] + '</p>' : '') + list + '</section>';
    });
    if (v.unknown.length) {
      h += '<details class="tr-group"><summary>Finished roofs with no shingle on file (' + v.unknown.length + ')</summary><p class="tr-dim">The estimate does not say whose shingles went on.</p><ul class="tr-list">' +
        v.unknown.map(function (r) { seen[r.key] = r; return '<li class="tr-row"><div class="tr-name">' + title(r) + '</div><div class="tr-acts">' + btn('track', r, 'TAMKO roof') + btn('skip', r, 'Not TAMKO') + '</div>' + said(r.key) + '</li>'; }).join('') + '</ul></details>';
    }
    if (v.others.length) {
      v.others.forEach(function (r) { seen[r.key] = r; });
      h += '<details class="tr-group"><summary>Add an older TAMKO roof</summary><p class="tr-dim">Finished jobs with no shingle on file. Pick one to track it.</p><div class="tr-form"><label class="tr-lbl">Finished job<select class="tr-in" id="trAdd"><option value="">Pick a job</option>' +
        v.others.map(function (r) { return '<option value="' + esc(r.key) + '">' + esc(r.name + (r.jobTitle ? ', ' + r.jobTitle : '')) + '</option>'; }).join('') + '</select></label><button type="button" class="tr-btn tr-main" data-tr-act="add">Add</button></div></details>';
    }
    if (!v.rows.length && !v.unknown.length) h += '<p class="tr-empty">No finished TAMKO roofs yet.</p>';
    return h;
  }
  function paint() {
    if (!overlay) return;
    var box = overlay.firstChild, keep = overlay.scrollTop, open = [];
    if (!box) {
      box = doc.createElement('div');
      box.className = 'tr-box';
      box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-labelledby', 'trTitle');
      overlay.appendChild(box);
    }
    box.querySelectorAll('details').forEach(function (d) { if (d.open) open.push(d.firstChild.textContent.replace(/\s*\(\d+\)$/, '')); });
    box.innerHTML = bodyHtml();
    box.querySelectorAll('details').forEach(function (d) { if (open.indexOf(d.firstChild.textContent.replace(/\s*\(\d+\)$/, '')) !== -1) d.open = true; });
    overlay.scrollTop = keep;
  }
  function loadPayments() {
    var R = w.NBDRevenue;
    if (Array.isArray(invoices()) || !R || typeof R.loadInvoices !== 'function') return;
    Promise.resolve().then(function () { return R.loadInvoices(); }).then(function () { st.payFailed = !Array.isArray(invoices()); }, function () { st.payFailed = true; }).then(repaint);
  }
  function open() {
    if (!available()) return false;
    if (!overlay) {
      opener = doc.activeElement;
      st.edit = null; st.said = {}; st.settings = false; st.setSaid = ''; st.payFailed = false;
      overlay = doc.createElement('div');
      overlay.className = 'tr-overlay';
      doc.body.appendChild(overlay);
    }
    paint();
    loadPayments();
    var x = overlay.querySelector('.tr-x');
    if (x) x.focus();
    return true;
  }
  function close() {
    if (overlay) overlay.remove();
    overlay = null;
    if (opener && opener.focus && opener.isConnected) opener.focus();
    opener = null;
  }

  // ── entry points ─────────────────────────────────────────────────────
  function button() {
    var b = doc.getElementById('tamkoRegBtn');
    if (b) return b;
    var next = doc.getElementById('estimateFollowBoardBtn'), prev = doc.getElementById('speedToLeadBtn');
    var host = (next || prev || {}).parentNode;
    if (!host) return null;
    b = doc.createElement('button');
    b.type = 'button'; b.id = 'tamkoRegBtn'; b.className = 'btn btn-ghost crm-hdr-btn'; b.hidden = true;
    b.title = 'Finished TAMKO roofs: days left to register, and your count for the year';
    b.setAttribute('data-tr-act', 'open');
    b.innerHTML = '🛡️ <span class="crm-hdr-btn-label">TAMKO warranties</span><span class="tr-badge" hidden></span>';
    host.insertBefore(b, next);
    return b;
  }
  function homeText(v) {
    var c = {}, parts = [];
    v.rows.filter(L.needsOwner).forEach(function (r) { c[r.state] = (c[r.state] || 0) + 1; });
    if (c.overdue) parts.push(c.overdue + ' past the 90 days');
    if (c.ready) parts.push(c.ready + ' ready to register');
    if (c.waiting) parts.push(c.waiting + ' unpaid with ' + L.SOON_DAYS + ' days or fewer left');
    if (c.no_date) parts.push(c.no_date + ' without a finish date');
    return parts.join(', ');
  }
  function sync() {
    var on = available(), v = on ? view() : null, b = button();
    if (b) {
      b.hidden = !on;
      var n = b.querySelector('.tr-badge');
      n.hidden = !(v && v.attention); n.textContent = v ? String(v.attention) : '';
    }
    var el = doc.getElementById('homeTamkoReg'), at = doc.getElementById('homeAttention');
    if (!el && on && at) {
      el = doc.createElement('section');
      el.id = 'homeTamkoReg'; el.className = 'tr-home'; el.setAttribute('aria-label', 'TAMKO warranties');
      at.parentNode.insertBefore(el, at);
    }
    if (el) {
      el.hidden = !(v && v.attention);
      el.innerHTML = el.hidden ? '' : '<div><strong>TAMKO warranties</strong><div class="tr-dim">' + esc(homeText(v)) + '</div></div><button type="button" class="tr-btn" data-tr-act="open">Open</button>';
    }
  }
  /** The customer page's block inside the Finished-job check; '' when this job has nothing to track. */
  function cardHtml(lead, paid, paidKnown) {
    if (!available() || !lead) return '';
    var r = L.rowFor(lead, Array.isArray(w._customerEstimates) ? w._customerEstimates : (w._estimates || []), context(function () { return paid === true; }));
    if (!r) return '';
    seen[r.key] = r;
    var head = '<div class="tr-card" role="group" aria-label="TAMKO warranty registration"><div class="tr-gh">TAMKO warranty registration</div>';
    if (r.unknown) return head + '<p class="tr-text">The estimate does not say whose shingles went on.</p><div class="tr-acts">' + btn('track', r, 'TAMKO roof') + btn('skip', r, 'Not TAMKO') + '</div>' + said(r.key) + '</div>';
    return head + '<p class="tr-text"><strong>' + esc(r.shingle) + '.</strong> ' + lines(r, paidKnown).map(esc).join(' ') + '</p><div class="tr-acts">' + acts(r) + '</div>' + said(r.key) +
      '<p class="tr-dim">You register it on TAMKO’s site. Nothing is sent from here.</p></div>';
  }
  function repaint() {
    paint(); sync();
    if (w._currentLead && doc.getElementById('closeoutPanel') && w.JobCloseout) w.JobCloseout.render(w._currentLead);
  }

  // ── saving ───────────────────────────────────────────────────────────
  var DONE = { register: 'Marked registered.', finished: 'Finish date saved.', skip: 'Marked as not registering.', track: 'Back on the list.', undo: 'Back on the list.' };
  async function save(r, act, value) {
    if (!r || st.busy[r.key] || !available() || !w.NBDJobs) return;
    var c = L.change(r.card, act, value, { uid: w._user.uid, today: today(), at: new Date().toISOString() });
    if (c.error) { st.said[r.key] = c.error; repaint(); return; }
    st.busy[r.key] = true; repaint();
    try {
      await w.NBDJobs.update(r.card, r.jobId, { warrantyReg: c.value });
      r.card.warrantyReg = c.value;
      st.edit = null; st.said[r.key] = DONE[act];
    } catch (e) {
      st.said[r.key] = 'Not saved. ' + ((e && (e.code || e.message)) || 'Try again.');
    }
    st.busy[r.key] = false; repaint();
  }
  async function saveSettings() {
    function val(id) { var el = doc.getElementById(id); return el ? el.value : ''; }
    if (!available() || typeof w._saveCompanyProfile !== 'function') return;
    var set = L.settingsOf({ tamkoRegistrations: { goal: val('trGoal'), startMonth: val('trMonth'), papers: val('trPapers').split('\n') } });
    try {
      await w._saveCompanyProfile({ tamkoRegistrations: set });
      if (w._companyProfile) w._companyProfile.tamkoRegistrations = set;
      st.settings = false; st.setSaid = 'Saved.';
    } catch (e) { st.setSaid = 'Not saved. ' + ((e && (e.code || e.message)) || 'Try again.'); }
    repaint();
  }

  doc.addEventListener('click', function (ev) {
    if (overlay && ev.target === overlay) { close(); return; }
    var t = ev.target && ev.target.closest ? ev.target.closest('[data-tr-act]') : null;
    if (!t) return;
    var act = t.getAttribute('data-tr-act'), r = seen[t.getAttribute('data-tr-key')];
    if (act === 'open') open();
    else if (act === 'close') close();
    else if (act === 'settings') { st.settings = !st.settings; st.setSaid = ''; paint(); }
    else if (act === 'save-settings') saveSettings();
    else if (act === 'add') { var pick = doc.getElementById('trAdd'); save(seen[pick ? pick.value : ''], 'track'); }
    else if (!r) return;
    else if (act === 'ask-register' || act === 'ask-finished') { st.edit = { key: r.key, act: act.slice(4), day: '' }; delete st.said[r.key]; repaint(); }
    else if (act === 'cancel') { st.edit = null; delete st.said[r.key]; repaint(); }
    else if (act === 'save-register' || act === 'save-finished') {
      var box = t.closest('.tr-form'), inp = box && box.querySelector('[data-tr-day]');
      var value = inp ? inp.value : '';
      st.edit = { key: r.key, act: act.slice(5), day: value };
      save(r, act.slice(5), value);
    } else save(r, act);
  });
  doc.addEventListener('keydown', function (ev) { if (overlay && ev.key === 'Escape') close(); });
  // A background refresh never wipes a date being typed.
  function refreshed() {
    sync();
    var a = doc.activeElement;
    if (overlay && !(a && overlay.contains(a) && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName))) paint();
  }
  // 'nbd:view-entered' = the Pipeline was just drawn: its Filters menu did not exist before, so the button goes in now.
  ['nbd:data-refreshed', 'nbd:view-entered', 'nbd:jobs-loaded', 'nbd:invoices-loaded', 'nbd:flags-loaded'].forEach(function (e) { w.addEventListener(e, refreshed); });
  sync();

  w.NBDTamkoReg = { open: open, close: close, sync: sync, available: available, cardHtml: cardHtml };
})();

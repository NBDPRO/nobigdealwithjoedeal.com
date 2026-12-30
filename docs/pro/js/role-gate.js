/**
 * role-gate.js — the one place the CRM client knows the 'viewer' role is
 * read-only.
 *
 * WHY (2026-09-25, Jo's decision B, final): "The 'viewer' role is READ-ONLY
 * everywhere: a viewer can read what their company role allows but cannot
 * create, update or delete any tenant data — including rows under leads they
 * own." firestore.rules and storage.rules now refuse every such write
 * (notViewer() / ownerWrites(); documentation/audit/ROLE-TIGHTENING-2026-09-25.md).
 * Before that a viewer could add notes, tasks, photos, estimates and leads,
 * and the pages offered every one of those buttons. Once the rules refuse
 * them, the same buttons become silent failures (or, worse, an optimistic UI
 * that shows a note land and then quietly drops it). This file makes the
 * client honest about the role, in three layers:
 *
 *   1. NOT OFFERED. When the signed-in claims say role === 'viewer', <html>
 *      gets `nbd-role-viewer` and the write controls listed below are hidden.
 *      Both pages route their buttons through data-action (customer.html) or
 *      data-action="call" + data-fn (dashboard.html), so the lists name those
 *      handlers rather than tagging markup one button at a time.
 *   2. NOT RUN. A capture-phase click/keydown guard on document stops any
 *      gated control that is still reachable (a menu rendered before claims
 *      resolved, keyboard activation, a control the CSS cannot reach) BEFORE
 *      the pages' bubble-phase delegates see it, and says why.
 *   3. NEVER SILENT. Every Firestore/Storage write the pages make through the
 *      window.* globals (addDoc, setDoc, updateDoc, deleteDoc, writeBatch().
 *      commit, runTransaction, uploadBytes, uploadBytesResumable) is watched
 *      WHILE THE USER IS A VIEWER: if it is refused with permission-denied,
 *      the user is told "Your role is view-only" instead of the write failing
 *      silently or being reported as a generic error. This covers every write
 *      path layers 1-2 do not list. It never blocks a write itself, and for
 *      every other role the wrapper hands back the untouched promise with no
 *      handler attached (see watchResult), so no other role's behaviour
 *      changes and the rules stay the only authority.
 *
 * Save functions for the core actions (notes, tasks, drawings, documents,
 * warranty claims, photos, estimates and the estimates-list duplicate /
 * rename / assign / delete / make-primary actions, knocks, the lead itself)
 * also call NBDRole.guard() first, which covers entry points that are not a
 * click on a listed control: keyboard shortcuts, the command palette,
 * drag-and-drop, the EstimatePreview sheet, a map long-press.
 *
 * A viewer's own user-scoped writes (settings, notification read state,
 * template forks) are untouched: the rules allow them and nothing here blocks
 * a write.
 *
 * Loaded with `defer` BEFORE the page's bootstrap module, so the accessors
 * below exist before the bootstrap assigns window._userClaims / window.addDoc.
 */
(function () {
  'use strict';
  if (window.NBDRole) return;

  var VIEW_ONLY = 'Your role is view-only \u2014 ask an owner or manager to make this change.';

  // ── Layer 1 + 2: write controls, by the handler they dispatch to ──────────
  // customer.html: <el data-action="fnName"> → window[fnName] (customer-tasks-ui.js
  // _nbdCustomerActionDispatch). dashboard.html uses a few bare data-action
  // names too (newEstimate, docgen).
  var WRITE_ACTIONS = [
    // lead edit
    'openEditCustomerModal', 'saveCustomerEdits', 'addServiceAddressRow', 'removeServiceAddressRow',
    'progressStage', 'openClaimEditor', 'saveClaimEdits', '_sendReferralCodeAndSms',
    // kanban card overflow (crm-pipeline.js card actions)
    'edit-lead', 'delete-lead', 'move-card',
    // notes
    'openNotesModal', 'saveNote', 'quickAddNote',
    // tasks + events
    'openTaskModal', 'saveTask', 'openEventModal', 'saveEvent',
    // photos
    'openUploadModal', 'uploadPhotos', 'togglePhotoSelectMode', 'applyBulkPhotoDelete', 'deletePhoto',
    'quickSetPhase', 'quickSetSeverity', 'setCoverPhotoFromPopup', '_openPhotoInEditorAndClose',
    'peDeletePhoto', 'peStagePhoto', 'peTagToggle', 'peBulkAnalyze',
    // documents (generate, upload, signed upload, delete) + photo reports.
    // generateCustomerDoc tiles and docgen rows are BLOCK_ONLY below, not here.
    'openDocCreateModal', 'openDocUploadModal', 'uploadDocuments', 'uploadSignedDoc',
    '_pickCustomerDoc', 'deleteCustomerDoc',
    'openPhotoReportPicker', 'generatePhotoReport',
    // estimates
    'openEstimateModal', 'saveEstimate', '_openInDashboardEstimate', '_openInDashboardJobTemplates',
    'newEstimate',
    // money + outreach that files a record
    'NBDCustomerInvoices.markPaid', 'ReviewEngine.sendReviewSMS',
    // the review ask by email (lead-brief.js, 2026-10-04)
    'NBDLeadAI.askReview',
    // record a payment (may create the job's invoice) / send a balance (2026-10-03)
    'NBDCustomerInvoices.recordPayment', 'NBDCustomerInvoices.sendBalance',
    // start an invoice from the Invoices & Payments panel (2026-12-20)
    'NBDCustomerInvoices.newInvoice',
    // email a payment's drafted receipt to the customer (2026-10-04)
    'NBDCustomerInvoices.sendReceipt',
    // the rep's note on the homeowner portal's Today card (2026-11-04)
    'editPortalNote',
  ];
  // dashboard.html: <el data-action="call" data-fn="fnName">.
  var WRITE_FNS = [
    // lead create / edit / delete / bulk
    'openLeadModal', 'saveLead', 'saveQuickLead', '_mCreate', 'editCardDetails', 'cdaEditLead',
    'confirmDeleteLead', 'cdaConfirmPromote', 'openLeadImport', 'loadSampleData',
    'bulkAssignCarrier', 'bulkAssignDamage', 'bulkAssignJobType', 'bulkAssignSource',
    'bulkDelete', 'bulkMoveStage', 'bulkSnoozeLeads',
    // notes + tasks
    'addTask', 'cdaOpenTaskModal', '_mJdQuickAddNote',
    // drawings + map
    'saveDrawingToCustomer', 'saveZone', 'startZoneDraw', 'commitPin', 'importToEstimate',
    // estimates
    'startNewEstimate', 'saveEstimate', 'openQMImportModal',
    // documents, invoices, voice memos
    'openUploadDoc', 'saveDocUpload', 'cdaInvoice', 'cdaVoiceMemo',
    // knocks (Prospects "+ New Knock"; D2D.openQuickKnock is guarded too),
    // and the Settings rules self-test, which creates a probe lead.
    'openD2DOrGo', 'testFirestoreRules',
    // 2026-09-25: controls whose Cloud Function now refuses a viewer
    // (functions/shared.js assertNotViewer). Card detail: 🛡️ Storm Proof
    // (attachStormProof writes a storm_proofs record), Share / Revoke portal
    // link (createPortalToken / revokePortalToken); Reports: ✨ Enrich Data
    // (backfillAnalytics rewrites the caller's knocks and leads).
    'verifyStormProofForLead', 'cdaSharePortalLink', 'cdaRevokePortalLink', 'enrichReportData',
  ];
  // Controls with no data-action of their own.
  var WRITE_IDS = [
    'quickNoteWrap',        // customer.html inline note composer (textarea + Send)
    'editEstimateBtn',      // estimate viewer: Edit in Builder
    'deleteEstimateBtn',    // estimate viewer: Archive
    'repMsgSend',           // portal-message reply
    'repMsgText',           // …and its textarea (a composer with no Send button)
    'v2measureBtn',         // estimate builder 📐 Auto-measure: a paid requestMeasurement order (2026-09-25)
  ];
  // Controls dispatched by their own module's attribute, not data-action.
  // Added 2026-09-25 from the #1776 review: each of these was still offered
  // to a viewer and failed with a generic error ("Failed to rename", "Failed
  // to add supplier") or a bare view-only toast once the rules refused it.
  var WRITE_SELECTORS = [
    // Estimates list card (dashboard-widgets.js). Open/preview stay: reading.
    '.est-act-btn[data-act="duplicate"]', '.est-act-btn[data-act="rename"]',
    '.est-act-btn[data-act="assign"]', '.est-act-btn[data-act="delete"]',
    // EstimatePreview sheet (estimate-preview.js). Edit opens the builder to read.
    '[data-ep-action="assign"]', '[data-ep-action="duplicate"]', '[data-ep-action="archive"]',
    // Customer estimate hub (customer-estimate-hub.js). Edit opens the builder.
    '[data-ceh-act="primary"]', '[data-ceh-act="duplicate"]', '[data-ceh-act="assign"]',
    '[data-ceh-act="archive"]', '[data-ceh-act="new"]',
    // Expenses view (expenses.js): log, supplier, recurring, deletes.
    '[data-exp-action="open-form"]', '[data-exp-action="open-supplier"]',
    '[data-exp-action="add-recurring"]', '[data-exp-action="del-recurring"]',
    '[data-exp-action="del-supplier"]', '[data-exp-action="delete"]', '[data-exp-action="edit"]',
    // Yard Signs view (yard-signs.js): place, pick up, extend, mark missing.
    '[data-ys-action="open-place"]', '[data-ys-action="save-place"]', '[data-ys-action="pickup"]',
    '[data-ys-action="extend"]', '[data-ys-action="missing"]',
    // Invoice detail (invoice-pipeline.js, 2026-09-29): Record Payment and
    // 📎 Attach proof both write the invoice's payments[] ledger (and upload to
    // Storage, which refuses a viewer). 📎 View stays: reading.
    '[data-ip-action="markPaid"]', '[data-ip-action="attachProof"]',
    // ↶ Reverse a payment (2026-11-14): owner side only, rendered only for it.
    '[data-ip-action="reversePayment"]',
    // Remove a duplicate Stripe entry (NBD-0181, 2026-12-15): owner side only, rendered only for it.
    '[data-ip-action="removeDuplicateStripe"]',
    // Find duplicates "Keep this one" merges customers (2026-12-15): owner side only, rendered only for it.
    '[data-dup-act="merge"]',
    // ✉️ Send receipt emails the customer and writes payments[] (2026-10-04).
    '[data-ip-action="sendReceipt"]',
    // Kanban card "+" (no tasks yet = "Add a task"). A card WITH tasks keeps
    // its count badge; its click is refused by tasks.js openTaskModal's guard.
    '.kc-task-badge.empty',
    // customer.html phone quick-action bar: Task (Call/Text/Email stay).
    '#nbd-quick-action-bar .qab-task',
    // Smart Follow-up sends to the homeowner. (sendEmail has refused a viewer
    // server-side since 2026-06-24 and sendSMS does since 2026-09-25; not
    // offering the send is still the honest UI.)
    '[data-csf-action="sms"]', '[data-csf-action="email"]',
    // 2026-09-25 — controls whose Cloud Function now refuses a viewer and
    // whose own error handling would have hidden why:
    // Close board 📱 Text / 📧 Email / 🔗 Copy each mint a deal-room accept
    // link (createDealAcceptToken) and failed as "Could not create the accept
    // link — try again". Preview stays: reading.
    '[data-cb-action="sendSMS"]', '[data-cb-action="sendEmail"]', '[data-cb-action="copyLink"]',
    // D2D knock detail 📐 Order precise roof report: a paid requestMeasurement
    // order that failed as "Could not order the report".
    '[data-d2d-action="orderRoofReport"]',
    // Photo lightbox ✨ Analyze damage with AI: analyzeRoofPhoto spends a
    // vision call and stamps the result onto the photo.
    '.pa-analyze-btn',
    // D2D address-quality panel 🔁 re-verify (one knock, or the batch): each
    // bills resolveAddress (now refused to a viewer, #1780 review) and then
    // rewrites the knock, which the rules refuse a viewer. "Load owner & roof
    // intel" stays: reading.
    '[data-d2d-action="reverifyKnock"]', '[data-d2d-action="reverifyPending"]',
    // Money view → Stripe panel (stripe-ledger-panel.js, 2026-09-29): assign a
    // payment to a customer, open Sync from Stripe, and its preview / Apply.
    // Each books money through an owner-only callable (and the whole panel is
    // not rendered for a viewer or sales rep). Refresh stays: reading.
    '[data-sl-action="assign"]', '[data-sl-action="open-sync"]',
    '[data-sl-action="sync-preview"]', '[data-sl-action="sync-apply"]',
  ];
  // Stays VISIBLE (it shows state) but a viewer's click does nothing but explain.
  var BLOCK_ONLY = [
    '.nbd-tl-task',         // customer timeline task row: click toggles done
    '.nbd-tl-task-check',   // …and its checkbox
    '.nbd-share-toggle',    // photo "shared with homeowner" pill
    '[data-action="run-next-action"]',                    // kanban next-action chip (logs contact, ...)
    '[data-change-action="toggleJobChecklistItem"]',      // customer job checklist tick box
    '.est-lead-chip.unassigned',                          // estimates card "➕ Unassigned" (click = assign)
    // Document generation creates a document record for the lead, so it stays
    // refused — but the rows/tiles stay visible. Hiding them (the first cut of
    // #1776) left the Templates view's category headers counting "4 docs" over
    // empty accordions, and took the customer page's "Preview blank template"
    // (ⓘ, which writes nothing) with the tiles it sits in. See READ_INSIDE.
    '[data-action="docgen"]',                             // dashboard Templates view rows
    '[data-action="generateCustomerDoc"]',                // customer.html Generate Documents tiles
  ];
  // Read-only controls that sit INSIDE a gated control and must keep working
  // for a viewer: the capture guard lets a click on these through even though
  // an ancestor matches the gated selector.
  var READ_INSIDE = [
    '[data-action="_previewBlankDoc"]',   // ⓘ inside a generateCustomerDoc tile; a blank preview never persists
  ].join(',');

  function _attr(v) { return String(v).replace(/["\\]/g, '\\$&'); }
  var HIDE_SELECTORS = []
    .concat(WRITE_ACTIONS.map(function (a) { return '[data-action="' + _attr(a) + '"]'; }))
    .concat(WRITE_FNS.map(function (f) { return '[data-action="call"][data-fn="' + _attr(f) + '"]'; }))
    .concat(WRITE_IDS.map(function (i) { return '#' + i; }))
    .concat(WRITE_SELECTORS);
  var GATED_SELECTOR = HIDE_SELECTORS.concat(BLOCK_ONLY).join(',');

  // ── Role ──────────────────────────────────────────────────────────────────
  function claims() {
    try { return window._userClaims || {}; } catch (_) { return {}; }
  }
  // Only a POSITIVE 'viewer' claim is read-only. No claims yet, or a solo
  // operator with no role claim, is not evidence of restriction (the same
  // stance customer-bootstrap's read-only banner takes).
  // A cancelled plan's 30-day read-only grace (2026-10-04, tenant-ready):
  // billing-gate.js sets window.__nbdAccountReadOnlyUntil (ms) from
  // subscriptions/{companyId}.readOnlyUntil. The whole account is view-only
  // until then — the same controls hide, with its own explanation.
  function accountReadOnly() {
    try {
      var t = window.__nbdAccountReadOnlyUntil;
      return typeof t === 'number' && t > Date.now();
    } catch (_) { return false; }
  }
  var PLAN_READ_ONLY = 'Your plan ended — your account is read-only for 30 days. Export your data in Settings, or pick a plan to keep working.';
  function isViewer(c) {
    c = c || claims();
    return (!!c && c.role === 'viewer') || accountReadOnly();
  }
  function noticeText() { return accountReadOnly() ? PLAN_READ_ONLY : VIEW_ONLY; }
  function canWrite(c) { return !isViewer(c); }

  var _lastNotice = 0;
  function notify() {
    var now = Date.now();
    if (now - _lastNotice < 2500) return;   // one toast per burst, not per write
    _lastNotice = now;
    if (typeof window.showToast === 'function') {
      try { window.showToast(noticeText(), 'info'); return; } catch (_) { /* fall through */ }
    }
    try {
      var el = document.getElementById('nbdRoleViewOnlyNotice');
      if (!el) {
        el = document.createElement('div');
        el.id = 'nbdRoleViewOnlyNotice';
        el.setAttribute('role', 'status');
        el.style.cssText = 'position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:100000;'
          + 'background:#1A3057;color:#fff;padding:10px 16px;border-radius:8px;font-size:13px;'
          + 'font-weight:600;max-width:calc(100vw - 32px);box-shadow:0 6px 20px rgba(0,0,0,.3);';
        document.body.appendChild(el);
      }
      el.textContent = noticeText();
      clearTimeout(el._t);
      el._t = setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 4000);
    } catch (_) { /* never let the notice itself throw */ }
  }

  // Call at the top of a save/open function: returns false (and explains) for
  // a viewer, true for everyone else.
  function guard() {
    if (!isViewer()) return true;
    notify();
    return false;
  }

  function isDenied(err) {
    if (!err) return false;
    var code = String(err.code || '');
    var msg = String(err.message || err);
    return code === 'permission-denied' || code === 'storage/unauthorized'
      || /PERMISSION_DENIED|insufficient permissions/i.test(msg);
  }
  function onWriteError(err) {
    if (isViewer() && isDenied(err)) notify();
  }

  // ── A finished job's record is locked (2026-12-29, functions/job-lock.js) ──
  // firestore.rules refuses an edit or delete of a record the server stamped with
  // `jobLock`. "Missing or insufficient permissions" tells nobody why, so a
  // refused write on one of these records is looked up once, and when a lock is
  // the reason the error carries these words instead (code 'job-locked'). Every
  // other write, and every other refusal, is handed back as it was.
  var JOB_LOCKED = 'This job is closed and paid, so its record is locked. An owner or manager can unlock it on the customer page. New photos can still be added.';
  var LOCKABLE = /^((photos|estimates|invoices|reports)\/[^/]+|leads\/[^/]+(\/(documents|jobs)\/[^/]+)?)$/;
  function pathOf(ref) { return ref && typeof ref.path === 'string' && LOCKABLE.test(ref.path) ? ref.path : ''; }
  function isLockedRecord(path, d) {
    if (!d) return false;
    if (/\/jobs\//.test(path)) return !!d.recordLock;
    if (/^leads\/[^/]+$/.test(path)) return Array.isArray(d.lockedJobs) && d.lockedJobs.length > 0;
    return !!d.jobLock;
  }
  /** → the error to show: a plain-words one when a locked job refused the write, else the one given. */
  function explainLocked(err, refs) {
    var list = [].concat(refs || []).filter(pathOf).slice(0, 25);
    if (!isDenied(err) || !list.length || typeof window.getDoc !== 'function') return Promise.resolve(err);
    return Promise.all(list.map(function (ref) {
      return Promise.resolve().then(function () { return window.getDoc(ref); })
        .then(function (s) { return !!(s && s.exists && s.exists()) && isLockedRecord(ref.path, s.data()); }, function () { return false; });
    })).then(function (hits) {
      if (!hits.some(Boolean)) return err;
      var e = new Error(JOB_LOCKED);
      e.code = 'job-locked';
      return e;
    });
  }
  /** For a caller that only answers true / false: says it when a lock is the reason. → true when it was. */
  function tellLocked(err, refs) {
    return explainLocked(err, refs).then(function (e) {
      if (!e || e.code !== 'job-locked') return false;
      if (typeof window.showToast === 'function') { try { window.showToast(JOB_LOCKED, 'info'); } catch (_) { /* no toast */ } }
      return true;
    });
  }
  // On a lead only the job checklists are part of the locked record; any other refused save there has another reason.
  function lockCanMatter(ref, args) {
    if (!pathOf(ref)) return false;
    if (!/^leads\/[^/]+$/.test(ref.path)) return true;
    return args.length === 1 || Object.keys((args[1] && typeof args[1] === 'object') ? args[1] : {})
      .some(function (k) { return /^(jobChecklist|roofCheckList|afterChecklist)(\.|$)/.test(k); });
  }
  function withLockWords(r, args) {
    if (isViewer() || !r || typeof r.then !== 'function' || !lockCanMatter(args[0], args)) return r;
    return r.then(undefined, function (err) {
      return explainLocked(err, args[0]).then(function (e) { throw e; });
    });
  }

  // ── Layer 3: watch the write globals ──────────────────────────────────────
  // The wrapper returns the ORIGINAL promise/task, so callers see exactly what
  // they saw before (rejection included). The extra .then only observes.
  //
  // Only for a viewer, decided per call (claims can land after the page's
  // first writes). WHY (review of #1776, 2026-09-25): attaching ANY handler
  // marks the promise as handled, so when the observer rode every write, an
  // owner's / manager's / rep's un-awaited write that failed (e.g.
  // maps-routing.js's fire-and-forget ml_training_data addDoc) stopped raising
  // 'unhandledrejection' — the event Sentry's global handler reports those
  // failures from. A sales_rep's two bare refused writes went from two events
  // on the base build to zero. Re-throwing from the observer is no fix: it
  // would raise a spurious unhandled rejection for every write the caller DOES
  // handle. The trade for a viewer is deliberate: their refused writes are
  // expected and explained on screen, so not reporting them is correct.
  function watchResult(r) {
    if (!isViewer()) return r;
    if (r && typeof r.then === 'function') {
      try { r.then(null, onWriteError); } catch (_) { /* not a real thenable */ }
    }
    return r;
  }
  function wrapWrite(fn) {
    if (typeof fn !== 'function' || fn.__nbdRoleGate) return fn;
    var w = function () { return withLockWords(watchResult(fn.apply(this, arguments)), arguments); };
    w.__nbdRoleGate = true;
    return w;
  }
  function wrapBatchFactory(fn) {
    if (typeof fn !== 'function' || fn.__nbdRoleGate) return fn;
    var w = function () {
      var b = fn.apply(this, arguments);
      if (b && typeof b.commit === 'function' && !b.__nbdRoleGate) {
        var commit = b.commit;
        try {
          var refs = [];
          ['update', 'delete', 'set'].forEach(function (op) {
            var orig = b[op];
            if (typeof orig !== 'function') return;
            b[op] = function (ref) { if (lockCanMatter(ref, op === 'delete' ? [ref] : arguments)) refs.push(ref); return orig.apply(b, arguments); };
          });
          b.commit = function () {
            var r = watchResult(commit.apply(b, arguments));
            if (isViewer() || !refs.length || !r || typeof r.then !== 'function') return r;
            return r.then(undefined, function (err) { return explainLocked(err, refs).then(function (e) { throw e; }); });
          };
          b.__nbdRoleGate = true;
        } catch (_) { /* frozen batch: leave it */ }
      }
      return b;
    };
    w.__nbdRoleGate = true;
    return w;
  }
  // An accessor, not a one-time wrap: the bootstrap modules assign these
  // globals AFTER this file runs (and billing-gate / nbd-auth re-assign
  // _userClaims later), so every assignment passes through the setter.
  function watchGlobal(name, wrapFn, onSet) {
    var current = wrapFn ? wrapFn(window[name]) : window[name];
    try {
      Object.defineProperty(window, name, {
        configurable: true,
        enumerable: true,
        get: function () { return current; },
        set: function (v) {
          current = wrapFn ? wrapFn(v) : v;
          if (onSet) onSet();
        },
      });
    } catch (_) {
      // Non-configurable (declared with var/function by some script): wrap
      // what is there now; later reassignments go unwatched.
      if (wrapFn) { try { window[name] = wrapFn(window[name]); } catch (__) { /* ignore */ } }
    }
  }

  // ── Layer 1: the class that drives the CSS ────────────────────────────────
  function sync() {
    var root = document.documentElement;
    if (root && root.classList) root.classList.toggle('nbd-role-viewer', isViewer());
  }

  function injectStyle() {
    if (document.getElementById('nbdRoleGateStyle')) return;
    var st = document.createElement('style');
    st.id = 'nbdRoleGateStyle';
    st.textContent = HIDE_SELECTORS.map(function (s) { return 'html.nbd-role-viewer ' + s; }).join(',\n')
      + '{display:none!important}';
    (document.head || document.documentElement).appendChild(st);
  }

  // ── Layer 2: the capture-phase guard ──────────────────────────────────────
  function gatedEl(target) {
    if (!target || typeof target.closest !== 'function') return null;
    try {
      if (target.closest(READ_INSIDE)) return null;
      return target.closest(GATED_SELECTOR);
    } catch (_) { return null; }
  }
  function onActivate(e) {
    if (!isViewer()) return;
    if (e.type === 'keydown') {
      if (e.key !== 'Enter' && e.key !== ' ' && e.key !== 'Spacebar') return;
      // Never eat typing. A Space/Enter on a native control becomes a click,
      // which the click branch catches anyway.
      var t = e.target;
      if (t && (/^(INPUT|TEXTAREA|SELECT|BUTTON|A)$/.test(t.tagName) || t.isContentEditable)) return;
    }
    if (!gatedEl(e.target)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    notify();
  }

  // ── Whose look is it? (Joe, 2026-12-30) ──────────────────────────────────
  // Opening a customer's portal, proposal or signing link from the browser you run the CRM on is your
  // look, not the customer's. The browser says so with this marker, and functions/viewer-kind.js then
  // records no view and sends no alert. It holds the company and user id (neither is secret) and opens
  // nothing. Every sign-out lands on the login page, which takes it off (pages/login.js).
  // The cookie has to be named __session: Hosting drops every other name on the way to a function.
  function markViewer(c) {
    try {
      var co = c && (c.companyId || c.user_id || c.sub), u = c && (c.user_id || c.sub);
      if (!co || !/^[\w-]{1,128}$/.test(co) || !/^[\w-]{0,128}$/.test(u || '')) return; // claims not read yet: leave what is there
      var h = window.location.hostname;
      document.cookie = '__session=staff.' + co + (u ? '.' + u : '') +
        '; Path=/; Max-Age=' + 180 * 86400 + '; SameSite=Lax' +
        (window.location.protocol === 'https:' ? '; Secure' : '') +
        (/(^|\.)nobigdealwithjoedeal\.com$/.test(h) ? '; Domain=nobigdealwithjoedeal.com' : '');
    } catch (_) { /* no cookies: the look counts, as it always has */ }
  }

  function install() {
    watchGlobal('_userClaims', null, function () { sync(); markViewer(claims()); });
    ['addDoc', 'setDoc', 'updateDoc', 'deleteDoc', 'runTransaction', 'uploadBytes', 'uploadBytesResumable']
      .forEach(function (n) { watchGlobal(n, wrapWrite); });
    watchGlobal('writeBatch', wrapBatchFactory);
    injectStyle();
    document.addEventListener('click', onActivate, true);
    document.addEventListener('keydown', onActivate, true);
    sync();
  }

  window.NBDRole = {
    VIEW_ONLY: VIEW_ONLY,
    PLAN_READ_ONLY: PLAN_READ_ONLY,
    accountReadOnly: accountReadOnly,
    isViewer: isViewer,
    canWrite: canWrite,
    guard: guard,
    notify: notify,
    isDenied: isDenied,
    JOB_LOCKED: JOB_LOCKED,
    explainLocked: explainLocked,
    tellLocked: tellLocked,
    sync: sync,
    // exposed for tests (tests/role-gate.test.js)
    _gatedSelector: GATED_SELECTOR,
    _hideSelectors: HIDE_SELECTORS,
    _readInside: READ_INSIDE,
    _wrapWrite: wrapWrite,
    _wrapBatchFactory: wrapBatchFactory,
    _resetNoticeThrottle: function () { _lastNotice = 0; },
  };
  install();
})();

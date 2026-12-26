
let toggleCustomerPhotoReorder, _lightboxIndex, _lightboxSource; // module-local (globals Tranche 1 — was window.*)
import { initializeApp } from "/assets/vendor/firebase/10.12.2/firebase-app.js";
import { initializeAppCheck, ReCaptchaEnterpriseProvider, CustomProvider } from "/assets/vendor/firebase/10.12.2/firebase-app-check.js";
import { getAuth, onAuthStateChanged } from "/assets/vendor/firebase/10.12.2/firebase-auth.js";
import { getFirestore, initializeFirestore, collection, getDocs, getDoc, doc, query, orderBy, where, updateDoc, deleteDoc, serverTimestamp, addDoc, arrayUnion, arrayRemove, limit, runTransaction, setDoc, writeBatch } from "/assets/vendor/firebase/10.12.2/firebase-firestore.js";
import { getStorage, ref, uploadBytesResumable, uploadBytes, getDownloadURL } from "/assets/vendor/firebase/10.12.2/firebase-storage.js";
import { connectEmulatorsIfLocal, isLocalEmulatorEnv, emulatorAppCheckFakeToken } from "./nbd-emulator-connect.js"; // Audit #3: localhost-only, no-op in prod
// The canonical stage config. This page used to advance stages with a private
// hardcoded copy of the pipeline ladder and none of the kanban's bookkeeping;
// see progressStage below for what that cost. stageOptionsForType/
// resolvePipelineConfig/stageLabel added 2026-09-15 so progressStage reads
// the SAME ordered pipeline + tenant-custom-stage config the kanban does,
// instead of a hand-maintained duplicate that silently drifted from it.
import {
  stageRole as _stageRole, missingRequiredFields as _missingRequiredFields,
  stageOptionsForType as _stageOptionsForType, resolvePipelineConfig as _resolvePipelineConfig,
  stageLabel as _stageLabel, actionsForStage as _actionsForStage,
  preferredActionFor as _preferredActionFor,
  liveRoleHelpers as _liveRoleHelpers,
  requiredFieldLabel as _requiredFieldLabel,
  trackOf as _trackOf,
  subTypeOptionsFor as _subTypeOptionsFor,
} from "./crm-stages.js";
import { commitStageChange as _commitStageChange, stageMoveNeedsConfirm as _stageMoveNeedsConfirm } from "./stage-write.js";
// Estimate archive + lead primary/jobValue sync, shared with the dashboard's
// Delete (review R5-8-2).
import { archiveEstimateAndSyncLead } from "./estimate-lead-sync.js";
import { stageHistoryRow as _stageHistoryRow, stageHistoryTimeText as _stageHistoryTimeText } from "./stage-history-view.js";
import "./customer-estimate-log.js"; // window.NBDEstimateLog (CRM-004): Log Estimate's extra fields + unlogged-PDF strip
import "./job-close-prompts.js"; // window.NBDJobClosePrompts (CRM-006): paid in full → ask to close; closed → ask about reminders
// dashboard-bootstrap.module.js exposes these identically; mirrored here so
// stage-checklist.js's auto-task generator (window.StageChecklist, a plain
// script loaded on both pages) has the same functions to call regardless
// of which page fired the stage change.
window.actionsForStage = _actionsForStage;
window.preferredActionFor = _preferredActionFor;
// 2026-09-15 (Kanban filter unification) — no consumer on THIS page needs
// these yet (crm-pipeline.js/ask-joe-proactive.js/bottleneck-widget.js are
// all dashboard.html-only today), but every other crm-stages.js classifier
// is mirrored on both pages, and a future customer.html script reaching for
// "is this a job stage" shouldn't hit an asymmetry that only exists because
// nobody needed it yet.
// Tenant-aware (repo sweep 2026-11-17, M2): read companyProfile.pipelines at
// call time, so a custom won / lost / job stage classifies by its own role here
// as it does on the kanban (stage-write.js saves window.stageRole's answer).
const _liveRoles = _liveRoleHelpers(() => window._companyProfile && window._companyProfile.pipelines);
window.isWonStage = _liveRoles.isWonStage;
window.isLostStage = _liveRoles.isLostStage;
window.isJobStage = _liveRoles.isJobStage;
window.isTerminalStage = _liveRoles.isTerminalStage;


// Canonical "what stage comes next for this lead" (2026-09-15 foundation
// work). Replaces THREE independent hand-copied pipeline ladders that used
// to live on this page — the initial stage-button label computation
// further down this file, and progressStage()'s own PIPELINES +
// STAGE_LABELS objects — each liable to silently drift from crm-stages.js
// and from each other (a real, confirmed gap: a custom stage a tenant
// inserted via Settings > Pipelines was invisible to all three). Now reads
// the SAME tenant-resolved view order the kanban board's own "Move to
// stage…" picker uses (dashboard-bootstrap.module.js's window.
// stageOptionsForType override) via resolvePipelineConfig, with the same
// splice-VIEW_JOBS-after-contract_signed convergence rule.
// The lead's own ordered stage track (its jobType's tenant-resolved view, with
// the Jobs stages spliced in after contract_signed). Shared by _nextStageFor
// and the Project Timeline (customer-tasks-ui.js), which used to hard-code the
// insurance ladder — a cash / finance / custom-stage lead matched nothing
// there and showed no milestone reached at all.
function _pipelineFor(lead) {
  // Repair rides the Service track (crm-stages.js trackOf, 2026-12-20).
  const jobType = _trackOf((lead && lead.jobType) || 'insurance');
  const resolved = _resolvePipelineConfig(window._companyProfile && window._companyProfile.pipelines);
  const view = resolved.views[jobType] || resolved.views.insurance || { stages: [] };
  let pipeline = (view.stages || []).slice();
  if (jobType !== 'warranty' && jobType !== 'service') {
    // The track boards carry Installing + Closed columns themselves
    // (2026-10-01): take those out first so the full job sequence goes in
    // once, in order (else the ladder read Contract Signed → Installing →
    // Closed → Job Created …). Same rule as dashboard-bootstrap's picker.
    const jobsAll = ((resolved.views.jobs && resolved.views.jobs.stages) || []).filter(k => k !== 'contract_signed');
    pipeline = pipeline.filter(k => !jobsAll.includes(k));
    const at = pipeline.indexOf('contract_signed');
    if (at !== -1) {
      const jobs = jobsAll.slice();
      // Insert the job track AFTER any stages the tenant placed after Contract
      // Signed (the pipeline builder adds custom stages there, before Lost) —
      // i.e. at the first lost-role stage — not immediately after Contract
      // Signed. Splicing at at+1 pushed a custom stage past the whole job and
      // warranty track, so a Warranty Claim lead was offered "→ Move to
      // <custom production stage>" (CRM sweep R14, 2026-09-28). Stock
      // pipelines ([…, contract_signed, lost]) are unchanged.
      let ins = at + 1;
      while (ins < pipeline.length) {
        const m = resolved.stageMeta[pipeline[ins]];
        const role = (m && m.role) || (typeof _stageRole === 'function' ? _stageRole(pipeline[ins]) : null);
        if (role === 'lost' || pipeline[ins] === 'lost') break;
        ins++;
      }
      pipeline.splice(ins, 0, ...jobs);
    }
  }
  pipeline = pipeline.filter((k) => !(resolved.stageMeta[k] && resolved.stageMeta[k].hidden));
  return { pipeline, resolved };
}
window._leadPipelineFor = (lead) => { try { return _pipelineFor(lead).pipeline; } catch (_) { return null; } };

// Quick Quote (J-021) is not a boot script (dashboard-boot-budget): this stand-in
// fetches quick-quote.js on the first open, and that file replaces it. A Job
// Templates hand-off waiting in sessionStorage fetches it at once.
const QQ_SRC = '/pro/js/quick-quote.js?v=11';
function _loadQuickQuote() {
  const SL = window.ScriptLoader;
  return (SL && typeof SL.load === 'function') ? SL.load(QQ_SRC) : Promise.reject(new Error('no loader'));
}
if (typeof window.openQuickQuote !== 'function') {
  const lazyQuickQuote = function (rec) {
    _loadQuickQuote().then(() => {
      if (window.openQuickQuote !== lazyQuickQuote && typeof window.openQuickQuote === 'function') window.openQuickQuote(rec);
      else throw new Error('not loaded');
    }).catch(() => { if (window.showToast) window.showToast('Quick Quote did not load. Refresh the page.', 'error'); });
  };
  lazyQuickQuote._lazy = true;
  window.openQuickQuote = lazyQuickQuote;
  try { if (window.sessionStorage && window.sessionStorage.getItem('nbd_qq_prefill_v1')) _loadQuickQuote().catch(() => {}); } catch (_) {}
}

function _nextStageFor(lead) {
  const { pipeline, resolved } = _pipelineFor(lead);

  // Legacy 7-stage display-name compat — pre-freeform-pipeline lead docs.
  const legacyMap = {
    'New': 'contacted', 'Inspection': 'inspected', 'Inspected': 'claim_filed',
    'Estimate': 'contract_signed', 'Estimate Sent': 'contract_signed',
    'Approved': 'job_created', 'In Progress': 'install_complete', 'Complete': 'closed',
  };

  const current = (lead && lead.stage) || 'new';
  let nextStage = null;
  const idx = pipeline.indexOf(current);
  // "Next Stage" never means Lost (CRM sweep R14, 2026-09-28) — a custom stage
  // added after Lost offered "→ Move to Lost" as its next step. Skip every
  // lost-role stage; losing a job is its own action.
  const _isLost = (k) => {
    const meta = resolved && resolved.stageMeta && resolved.stageMeta[k];
    const role = (meta && meta.role) || (typeof window.stageRole === 'function' ? window.stageRole(k) : null);
    return role === 'lost' || k === 'lost';
  };
  if (idx >= 0) {
    for (let i = idx + 1; i < pipeline.length; i++) {
      if (!_isLost(pipeline[i])) { nextStage = pipeline[i]; break; }
    }
  } else if (legacyMap[current]) nextStage = legacyMap[current];
  if (!nextStage) return null;

  const label = (resolved.stageMeta[nextStage] && resolved.stageMeta[nextStage].label) || _stageLabel(nextStage) || nextStage;
  return { nextStage, label, resolved };
}

// Native alert() blocks the renderer until dismissed. standalone-compat.js
// only patches window.alert in PWA standalone mode (`if (!isStandalone)
// return`), so on desktop these were still blocking dialogs. This module
// reports through showToast everywhere else; these now match.
function _cbNotify(msg, kind) {
  if (typeof window.showToast === 'function') { window.showToast(msg, kind || 'info'); return; }
  if (kind === 'error') console.error('[customer]', msg); else console.log('[customer]', msg);
}
const firebaseConfig = {
  apiKey: "AIzaSyDTrotINzl2YjdGbH25BpC-FPv8i_fXNvg",
  authDomain: "nobigdeal-pro.firebaseapp.com",
  projectId: "nobigdeal-pro",
  storageBucket: "nobigdeal-pro.firebasestorage.app",
  messagingSenderId: "717435841570",
  appId: "1:717435841570:web:c2338e11052c96fde02e7b"
};

const app = initializeApp(firebaseConfig);
// App Check (NEW-D20): init BEFORE any callable fires so requests carry a
// real App Check token. replyToPortalMessage (and createPortalToken) are
// onCall with enforceAppCheck:true and reject with 'unauthenticated' in
// production without it. Mirrors dashboard-bootstrap.module.js. The site key
// is set by the classic js/dashboard-appcheck-config.js script in <head>.
const __APP_CHECK_KEY = (window.__NBD_APP_CHECK_KEY || '').trim();
if (isLocalEmulatorEnv() && !window.__NBD_APP_CHECK_INITIALIZED) {
  // Emulator rig only (no-op in production) — mirrors dashboard-bootstrap.
  // reCAPTCHA can't mint tokens off the registered origin, so on localhost
  // every enforced callable from this page (replyToPortalMessage, …) failed
  // "Unauthenticated" and those flows couldn't be QA'd (CRM sweep R14).
  try {
    window.__NBD_APP_CHECK = initializeAppCheck(app, {
      provider: new CustomProvider({ getToken: async () => emulatorAppCheckFakeToken() }),
      isTokenAutoRefreshEnabled: false
    });
    window.__NBD_APP_CHECK_INITIALIZED = true;
  } catch (e) {
    console.warn('[customer] App Check emulator shim init failed:', e);
  }
} else if (__APP_CHECK_KEY && !window.__NBD_APP_CHECK_INITIALIZED) {
  try {
    // Expose instance so NBDComms / claude-proxy can attach App Check headers.
    window.__NBD_APP_CHECK = initializeAppCheck(app, {
      provider: new ReCaptchaEnterpriseProvider(__APP_CHECK_KEY),
      isTokenAutoRefreshEnabled: true
    });
    window.__NBD_APP_CHECK_INITIALIZED = true;
  } catch (e) {
    console.error('[customer] App Check init failed:', e);
  }
} else if (!__APP_CHECK_KEY) {
  console.warn('[customer] App Check not configured — callables with enforceAppCheck WILL reject in production.');
}
const auth = getAuth(app);
// Same Firestore transport as the dashboard (nbd-auth.js, W159): HTTP long
// polling instead of the default WebChannel stream, which drops on phones,
// carrier proxies and locked-down WiFi. This page does not load nbd-auth.js,
// so before this it was the one CRM page left on the default stream.
// Memory cache, as getFirestore(app) gave. initializeFirestore throws if
// Firestore was already started on this app; use that instance then.
let db;
try {
  db = initializeFirestore(app, { experimentalForceLongPolling: true });
} catch (e) {
  console.warn('[customer] initializeFirestore failed, using existing:', e && e.message);
  db = getFirestore(app);
}
const storage = getStorage(app);
await connectEmulatorsIfLocal({ auth, db, storage }); // Audit #3: localhost-only, no-op in prod

// Make them globally accessible
// Expose Firebase to window scope for cross-boundary access
window.db = db;
window.auth = auth;
window.storage = storage;
window.getDoc = getDoc;
window.getDocs = getDocs;
window.doc = doc;
window.query = query;
window.orderBy = orderBy;
window.where = where;
window.limit = limit;
window.updateDoc = updateDoc;
window.writeBatch = writeBatch;
window.arrayUnion = arrayUnion;
window.arrayRemove = arrayRemove;
window.addDoc = addDoc;
    window.deleteDoc = deleteDoc;
window.collection = collection;
window.serverTimestamp = serverTimestamp;
// runTransaction + stageRole/stageLabel: exposed so stage-write.js's shared
// commitStageChange() (2026-09-15 foundation work) gets the same
// Firestore-transaction race safety here as on the kanban board — before
// this, only crm-pipeline.js's window.* assignments existed, so the same
// shared function silently fell back to a plain, unguarded updateDoc on
// this page. window.stageLabel resolves the tenant's pipeline config live
// (same as dashboard-bootstrap.module.js's override) so a renamed/custom
// stage's activity-log note reads correctly from here too, not just the
// default built-in label.
window.runTransaction = runTransaction;
window.setDoc = setDoc;
window.stageRole = _liveRoles.stageRole;
window.stageLabel = (k) => {
  const resolved = _resolvePipelineConfig(window._companyProfile && window._companyProfile.pipelines);
  return (resolved.stageMeta[k] && resolved.stageMeta[k].label) || _stageLabel(k) || k;
};
window.ref = ref;
window.uploadBytesResumable = uploadBytesResumable;
window.uploadBytes = uploadBytes;
window.getDownloadURL = getDownloadURL;

// Initialize globals needed by external modules (customer-portal, photo-report, review-engine, profit-tracker)
window._user = null;  // Set in onAuthStateChanged
window._leads = [];   // Populated with current customer data

// ── iOS bfcache reload guard ──
// Same fix as dashboard.html — when iOS restores this page from bfcache
// (swipe-up close → reopen), the Firestore SDK's connection is dead.
// Force a fresh navigation so loadCustomerData gets a live connection
// instead of hanging on a zombie WebSocket.
window.addEventListener('pageshow', (event) => {
  if (event.persisted) {
    console.log('[bfcache] customer page restored from bfcache — reloading');
    window.location.reload();
  }
});

// The account whose company profile this page last asked for (undefined
// until the first signed-in auth tick).
let _profileUid;

// Auth guard
onAuthStateChanged(auth, async (user) => {
  if (!user) {
    // Flush per-uid IDB cache so a future signin to a different
    // account doesn't read the previous rep's leftovers. Best-effort.
    try { window.NBDIDBCache && window.NBDIDBCache.clearAll(); } catch (_) {}
    window.location.href = '/pro/login.html';
    return;
  }

  // CRITICAL: Set global _user for external modules (customer-portal, photo-report, review-engine, profit-tracker)
  window._user = user;

  // A DIFFERENT account signed in over this tab (2026-09-25, second review of
  // #1774): the company profile was never reset here, so _ensureCompanyProfile
  // below answered "loaded" with the previous account's company still in
  // memory — this account's documents carried that company's brand and legal
  // text, and its customer IDs that company's prefix. Forget it before
  // anything awaits; the ensure below then reads this account's.
  if (_profileUid !== undefined && _profileUid !== user.uid && typeof window._resetCompanyProfile === 'function') {
    try { window._resetCompanyProfile(); } catch (_) { /* best-effort */ }
  }
  _profileUid = user.uid;

  // window._userClaims is the tenant/role record every team-scoped reader on
  // this page branches on — and NOTHING on customer.html was setting it. Its
  // only three writers repo-wide (billing-gate.js, dashboard-bootstrap.module.js,
  // nbd-auth.js) are all dashboard-side, so here it stayed undefined and every
  // consumer's `window._userClaims || {}` fallback silently selected the
  // owner-only branch of a deliberate owner-vs-team fork.
  //
  // The effect is invisible to a solo operator (companyId === uid makes both
  // branches identical) and wrong for everyone else: a company_admin or manager
  // opening a rep's job saw an empty Invoices panel, an empty Communication Log,
  // an empty photo gallery, understated job costs in the Profit panel, and a
  // "Read-only — this customer belongs to a teammate" banner they should never
  // get. Firestore would have served all of it — the rules already allow it
  // (leads/invoices/expenses are company-readable); the queries just never
  // asked for the team scope.
  //
  // Awaited, not fire-and-forget: the hydration below reads these branches, so
  // resolving late would still render the owner-only view. getIdTokenResult()
  // is served from the in-memory token unless it is expiring, so this does not
  // add a round trip on a normal load. Failure is non-fatal — falling back to
  // {} is exactly today's behaviour, so a token hiccup degrades to owner-scope
  // rather than blocking the page.
  try {
    const _tr = await user.getIdTokenResult();
    window._userClaims = (_tr && _tr.claims) || {};
  } catch (_) {
    window._userClaims = window._userClaims || {};
  }
  // Fetch the shop-wide Company Profile so generated docs use the rep's
  // saved legal text / financing / marketing. Fire-and-forget — defaults
  // are already in window._companyProfile.
  // Through _ensureCompanyProfile when it is there (2026-09-25, lane
  // profretry): a boot read that hit a cold Firestore channel ("client is
  // offline") used to give up after ~2.4s and never be asked again.
  // If company-profile.js has not run yet (deferred, later on the page) this
  // used to skip the read for good; now it leaves word, and that file starts
  // the read when it arrives.
  if (typeof window._ensureCompanyProfile === 'function') {
    window._ensureCompanyProfile().catch(() => {});
  } else if (typeof window._loadCompanyProfile === 'function') {
    window._loadCompanyProfile().catch(() => {});
  } else {
    window.__nbdCompanyProfileWanted = true;
  }
  // Partition the IDB cache by uid so two reps sharing a device
  // don't bleed cached lead/photo data across accounts.
  try { window.NBDIDBCache && window.NBDIDBCache.setActiveUid(user.uid); } catch (_) {}

  // Get customer ID from URL
  const params = new URLSearchParams(window.location.search);
  const customerId = params.get('id');

  // CRM audit 2026-11-06 (CU-F18): no id used to return silently, leaving a
  // blank (opacity:0) page. Say what happened and offer the way back.
  if (!customerId) {
    showError('No customer selected', 'This link has no customer in it. Open the customer from the pipeline.');
    document.documentElement.style.opacity = '1';
    return;
  }

  // Bug fix 2026-05-05: on iOS Safari (especially as a PWA), the first
  // getDoc after a fresh navigation occasionally hangs forever instead of
  // rejecting — the page just sits behind opacity:0 with no error. We
  // surface a "Connection is slow — Tap to retry" overlay after 8s so
  // the user has a visible escape hatch. Tapping it forces a hard reload,
  // which renegotiates the Firestore long-poll.
  const slowLoadWatchdog = setTimeout(() => {
    if (document.documentElement.style.opacity !== '1') {
      try { showSlowLoadHint(); } catch (e) { console.warn(e); }
    }
  }, 8000);

  try {
    await loadCustomerData(customerId);
    clearTimeout(slowLoadWatchdog);
    hideSlowLoadHint();
    document.documentElement.style.opacity = '1';
  } catch (error) {
    clearTimeout(slowLoadWatchdog);
    hideSlowLoadHint();
    console.error('Critical error:', error);
    document.documentElement.style.opacity = '1';
    showError('Something went wrong', 'Unable to load customer data. Please try again.');
  }
});

// ── Slow-load hint UI (escape hatch for hung iOS connections) ──
function showSlowLoadHint() {
  if (document.getElementById('slow-load-hint')) return;
  const overlay = document.createElement('div');
  overlay.id = 'slow-load-hint';
  overlay.style.cssText = 'position:fixed;inset:0;background:rgba(15,18,25,0.94);z-index:var(--z-overlay);display:flex;align-items:center;justify-content:center;padding:24px;opacity:1;';
  overlay.innerHTML = `
    <div class="cbx-slow">
      <div class="cbx-slow-icon">⏳</div>
      <div class="cbx-slow-title">Loading is taking a while</div>
      <div class="cbx-slow-body">
        This usually means the connection went stale (common on iOS after switching apps). Tap below to refresh — your data is safe.
      </div>
      <button id="slow-load-retry" style="
        background:var(--orange);
        color:#fff;border:none;padding:14px 28px;border-radius:8px;
        font-size:15px;font-weight:600;cursor:pointer;
        box-shadow:0 4px 12px rgba(161,74,34,0.3);
        -webkit-tap-highlight-color:transparent;">Refresh now</button>
      <div class="cbx-mt14">
        <button id="slow-load-back" style="
          background:transparent;color:var(--m);border:1px solid var(--br);
          padding:10px 22px;border-radius:8px;font-size:13px;cursor:pointer;
          -webkit-tap-highlight-color:transparent;">← Back to dashboard</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);
  const retry = document.getElementById('slow-load-retry');
  if (retry) retry.addEventListener('click', () => window.location.reload(), { once: true });
  const back = document.getElementById('slow-load-back');
  if (back) back.addEventListener('click', () => { window.location.href = '/pro/dashboard'; }, { once: true });
}
function hideSlowLoadHint() {
  const el = document.getElementById('slow-load-hint');
  if (el) el.remove();
}

// Wave 11 (2026-05-05): consume the handoff stashed by dashboard.html
// before navigation. If we have it, we can skip the initial Firestore
// getDoc entirely and render the page from already-loaded data —
// eliminating the iOS Safari cold-start hang. The handoff is age-
// limited (5 minutes) so a stale tab doesn't render ancient data.
//
// Audit CA defense-in-depth: also verify the handoff's userId matches
// the signed-in user. sessionStorage is shared across signin/signout
// in the same tab, so Rep A could stash a lead, fail to navigate, sign
// out; Rep B signs in same tab and visits the same lead URL — without
// this check Rep B would see Rep A's stashed lead. Firestore rules
// would deny the background revalidate, but the cached data already
// rendered. Fall back to Firestore (which fails closed) on mismatch.
function _readLeadHandoff(id) {
  try {
    const raw = sessionStorage.getItem('nbd_lead_handoff_' + id);
    if (!raw) return null;
    sessionStorage.removeItem('nbd_lead_handoff_' + id); // one-shot
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.lead) return null;
    if (typeof parsed.stashedAt === 'number' && Date.now() - parsed.stashedAt > 5 * 60 * 1000) {
      return null; // too old; fall back to Firestore
    }
    // Audit CA: reject handoff if the cached userId doesn't match the
    // currently signed-in user. Defense-in-depth — Firestore rules
    // still fail closed for non-owners on the cold path.
    const currentUid = window._user && window._user.uid;
    if (currentUid && parsed.lead.userId && parsed.lead.userId !== currentUid) {
      console.warn('[customer] handoff userId mismatch — ignoring stash');
      return null;
    }
    // Rehydrate Timestamp markers we serialized as { __ts: ms }.
    const out = { id };
    for (const k of Object.keys(parsed.lead)) {
      const v = parsed.lead[k];
      if (v && typeof v === 'object' && typeof v.__ts === 'number') {
        out[k] = { toMillis: () => v.__ts, seconds: Math.floor(v.__ts / 1000) };
      } else {
        out[k] = v;
      }
    }
    return out;
  } catch (e) { return null; }
}

// Wave 14: background revalidate for the handoff path. Fetches the
// canonical lead from Firestore and, if it's newer than what we
// rendered, updates window._currentLead + shows a small "Refreshed"
// indicator so the rep knows fresh data has arrived. Soft-fails on
// network errors — the page already has handoff data showing and we
// don't want to surface noise when the connection flakes briefly.
//
// Defers 1.5 seconds so the initial render completes first; we don't
// want the revalidate competing with sub-loaders for the iOS
// connection.
function _revalidateLeadInBackground(id, hydratedLead) {
  const REVALIDATE_DELAY_MS = 1500;
  const REVALIDATE_TIMEOUT_MS = 12_000;
  setTimeout(async () => {
    try {
      const fetched = await Promise.race([
        getDoc(doc(db, 'leads', id)),
        new Promise((_, rej) => setTimeout(() => rej(new Error('revalidate-timeout')), REVALIDATE_TIMEOUT_MS))
      ]);
      if (!fetched || !fetched.exists?.()) return;
      const fresh = { id: fetched.id, ...fetched.data() };
      const _toMs = (v) => {
        if (!v) return 0;
        if (typeof v.toMillis === 'function') return v.toMillis();
        if (typeof v === 'object' && typeof v.__ts === 'number') return v.__ts;
        return 0;
      };
      const handoffTs = _toMs(hydratedLead.updatedAt) || _toMs(hydratedLead.createdAt);
      const freshTs   = _toMs(fresh.updatedAt)        || _toMs(fresh.createdAt);
      // Only show the indicator + swap state if the server doc is
      // demonstrably newer. If they're identical, the handoff was
      // already current; quietly noop.
      if (freshTs > 0 && handoffTs > 0 && freshTs <= handoffTs) {
        console.log('[customer] background revalidate: handoff was current');
        return;
      }
      console.log('[customer] background revalidate: fresh data found, updating');
      window._leads = [fresh];
      window._currentLead = fresh;
      window._leadDoc = fresh;
      _showRefreshedIndicator();
      // Let any module that cares re-render off the new data. Sub-
      // pages (photos, documents, estimates) have their own loaders
      // and don't need to know; we just refresh the header bits we
      // know about.
      try {
        const nameEl  = document.getElementById('customerName');
        if (nameEl) {
          const n = `${fresh.firstName || ''} ${fresh.lastName || ''}`.trim();
          if (n) nameEl.textContent = n;
        }
        const stageEl = document.getElementById('customerStage');
        // A second job opened from its card keeps its own stage here (customer-jobs.js).
        if (stageEl && fresh.stage && !window._focusJobId) {
          // _stageLabel is module-scope (imported at the top of this file),
          // reachable from this closure directly — no window bridge needed.
          stageEl.textContent = window.stageLabel(fresh.stage) || fresh.stage;
          stageEl.className = 'stage-badge stage-' + String(fresh.stage).toLowerCase().replace(/[_\s]+/g, '-');
        }
        _renderCancelWindowChip(fresh);
      } catch (e) { /* non-fatal */ }
    } catch (e) {
      console.warn('[customer] background revalidate failed:', e.message);
    }
  }, REVALIDATE_DELAY_MS);
}

// Small "↻ Refreshed" indicator that fades in then out. Called when
// background revalidate finds newer data than what handoff rendered.
function _showRefreshedIndicator() {
  let pill = document.getElementById('nbd-refreshed-pill');
  if (pill) {
    // Already showing — re-trigger the fade.
    pill.style.opacity = '1';
    return;
  }
  pill = document.createElement('div');
  pill.id = 'nbd-refreshed-pill';
  pill.textContent = '↻ Refreshed with latest data';
  pill.style.cssText = `
    position:fixed; top:12px; left:50%; transform:translateX(-50%);
    background:var(--s2); color:var(--t); font-family:'Barlow',-apple-system,system-ui,sans-serif;
    font-size:12px; font-weight:600; padding:8px 14px; border-radius:999px;
    box-shadow:0 4px 12px rgba(0,0,0,0.25);
    z-index:var(--z-toast); opacity:0; transition:opacity .3s ease;
    pointer-events:none;`;
  document.body.appendChild(pill);
  // Trigger fade-in on next frame.
  requestAnimationFrame(() => {
    pill.style.opacity = '1';
    // Auto-fade after 3.2s.
    setTimeout(() => {
      pill.style.opacity = '0';
      setTimeout(() => pill.remove(), 350);
    }, 3200);
  });
}

// insurance-claim.js and profit-tracker.js are plain defer scripts placed
// AFTER this module in customer.html, so they may not have run yet when
// loadCustomerData reaches their panels. Every defer script has run by
// DOMContentLoaded (NBD-0308 follow-up, 2026-12-15).
const _pageScriptsReady = new Promise((resolve) => {
  if (document.readyState === 'complete') { resolve(); return; }
  document.addEventListener('DOMContentLoaded', () => resolve(), { once: true });
  window.addEventListener('load', () => resolve(), { once: true });
});

async function loadCustomerData(id) {
  try {
    // CRITICAL: Set global customerId FIRST so all sub-loaders have it
    window._customerId = id;

    // Track recently viewed
    trackRecentlyViewed(id);

    // Wave 11: try the in-memory handoff first. If present, skip the
    // initial Firestore round-trip — the page renders instantly from
    // dashboard's already-loaded copy. We still kick a background
    // revalidate after the rest of the page is wired up so any stale
    // fields catch up.
    const handoff = _readLeadHandoff(id);
    let lead;
    if (handoff) {
      console.log('[customer] hydrating from handoff cache (instant render)');
      lead = handoff;
      // Wave 14: fire a background revalidate so the page self-heals
      // if the cached lead is stale (e.g. another rep updated it
      // since the dashboard's last load). Don't await — the page is
      // already showing handoff data and we don't want to gate that
      // on a network round-trip that might hang on iOS Safari.
      _revalidateLeadInBackground(id, handoff);
    } else {
      // Cold path: fetch from Firestore.
      const leadSnap = await getDoc(doc(db, 'leads', id));
      if (!leadSnap.exists()) {
        // From the on-phone cache (offline, 2026-10-04 persistent cache) a
        // miss only means this customer was never opened on this phone — not
        // that it was deleted. Say which.
        if (leadSnap.metadata && leadSnap.metadata.fromCache) {
          showError('Not saved on this phone yet', 'You\'re offline and this customer hasn\'t been opened on this phone before. Reconnect to load it.');
          return;
        }
        showError('Customer not found', 'The customer you\'re looking for doesn\'t exist or has been deleted.');
        return;
      }
      lead = { id: leadSnap.id, ...leadSnap.data() };
    }


    // CRITICAL: Populate window._leads so external modules can find this lead
    window._leads = [lead];
    window._currentLead = lead;
    window._leadDoc = lead; // Used by document generator data bridge

    // ── Auto-assign Customer ID (NBD-0001 format) if missing ──
    // WRITER-ONLY (team visibility → manager edit rights, 2026-07): only
    // mint from the shared counter when THIS user can actually stamp the
    // lead — the owner, or same-company staff now that the rules'
    // staff-update clause exists. Anyone else (viewer, stale claims)
    // would burn a tenant ID in the counter transaction and then fail
    // the updateDoc, leaving permanent NBD-XXXX gaps.
    const _cidClaims = window._userClaims || {};
    // 2026-09-25 (Jo's decision B): a viewer who OWNS the lead passed the
    // owner check below and burned a number: the counter write succeeded and
    // the lead stamp was refused. Now both are refused, so skip the mint.
    const _cidCanWrite = lead.userId && window._user && (_cidClaims.role || '') !== 'viewer' && (
      lead.userId === window._user.uid
      || (['company_admin', 'manager'].includes(_cidClaims.role || '')
          && !!_cidClaims.companyId && lead.companyId === _cidClaims.companyId)
    );
    if (!lead.customerId && _cidCanWrite) {
      try {
        // NBD-leak gate (2026-07-29): this mint used to race company-profile
        // hydration. The auth callback fires _loadCompanyProfile() UN-awaited
        // and reaches here synchronously on the dashboard-handoff path, so
        // _custIdPrefix() still saw the bare NBD defaults and DETERMINISTICALLY
        // stamped a non-NBD tenant's lead 'NBD-00NN' from the shared platform
        // counter (un-salted, never self-heals — mint only runs when the ID is
        // absent). Await hydration; if the profile still isn't loaded, or any
        // helper is missing (page-scoped-helper rule: a typeof fallback here is
        // a silent wrong answer, not a safety net), SKIP the mint — the badge
        // stays hidden and a later visit mints correctly.
        if (window._companyProfileLoaded !== true && typeof window._loadCompanyProfile === 'function') {
          await window._loadCompanyProfile();
        }
        if (window._companyProfileLoaded !== true
            || typeof window._custIdMint !== 'function'
            || typeof window._formatCustomerId !== 'function') {
          throw new Error('company profile not hydrated — customer-ID mint skipped this visit');
        }
        const _cid = (lead && lead.companyId) || (window._user && window._user.uid);
        // Platform-identity veto (company-profile.js _custIdMint): null for a
        // non-NBD tenant whose brand still resolves as NBD — skip, never 'NBD-'.
        const _mint = window._custIdMint(_cid);
        if (!_mint) throw new Error('tenant brand not set — customer-ID mint skipped (platform-identity veto)');
        const _ctrId = _mint.counterId;
        const _pfx = _mint.prefix;
        const counterRef = doc(db, 'counters', _ctrId);
        const newId = await runTransaction(db, async (transaction) => {
          const counterSnap = await transaction.get(counterRef);
          let nextNum = 1;
          if (counterSnap.exists()) {
            nextNum = (counterSnap.data().next || 0) + 1;
          }
          transaction.set(counterRef, { next: nextNum }, { merge: true });
          return window._formatCustomerId(_pfx, nextNum, _cid);
        });
        await updateDoc(doc(db, 'leads', id), { customerId: newId });
        lead.customerId = newId;
        // The background revalidate may have swapped in a fresh copy of the
        // lead meanwhile (read before this write landed): give it the id too,
        // or Quick Quote and anything else reading window._currentLead says
        // "Not on the record" beside a badge that shows it (J-006 SWP-019).
        [window._currentLead, window._leadDoc].forEach((o) => { if (o && o !== lead && o.id === id && !o.customerId) o.customerId = newId; });
        console.log('✓ Assigned customer ID:', newId);
      } catch (cidErr) {
        console.warn('Could not assign customer ID:', cidErr);
      }
    }

    // Display customer ID badge
    if (lead.customerId) {
      document.getElementById('customerIdDisplay').textContent = lead.customerId;
      document.getElementById('customerIdBadge').style.display = '';
    }

    // Read-only affordance (team visibility, 2026-07): viewers — and any
    // session that can see this lead but not write it — get an explicit
    // banner instead of edit controls that silently bounce at the rules
    // layer. Staff (company_admin/manager) genuinely edit since the
    // manager-edit-rights change, so they get no banner.
    try {
      const _roClaims = window._userClaims || {};
      const _roRole = _roClaims.role || '';
      const _roIsOwner = lead.userId && window._user && lead.userId === window._user.uid;
      const _roIsStaff = ['company_admin', 'manager'].includes(_roRole)
        && !!_roClaims.companyId && lead.companyId === _roClaims.companyId;
      // Defence in depth on top of the claims fix above. With claims
      // unresolved, _roRole is '' and this collapsed to `!_roIsOwner` — so a
      // company_admin who genuinely can edit was told the record was read-only.
      // An UNKNOWN role is not evidence of restriction: claiming "belongs to a
      // teammate" on a lead the user can in fact edit is worse than showing no
      // banner, because the banner is the only thing telling them to stop.
      // 'viewer' is still asserted positively, since that one IS a real
      // restriction the rules enforce.
      const _roReadOnly = _roRole === 'viewer'
        || (!!_roRole && !_roIsOwner && !_roIsStaff && _roRole !== 'admin');
      if (_roReadOnly && !document.getElementById('nbdReadOnlyBanner')) {
        document.body.classList.add('nbd-readonly-customer');
        const b = document.createElement('div');
        b.id = 'nbdReadOnlyBanner';
        b.setAttribute('role', 'status');
        b.style.cssText = 'position:sticky;top:0;z-index:50;background:#1A3057;color:#fff;'
          + 'padding:8px 14px;font-size:13px;font-weight:600;text-align:center;';
        b.textContent = _roRole === 'viewer'
          ? 'Read-only — your role can view this customer but not make changes.'
          : "Read-only — this customer belongs to a teammate.";
        document.body.prepend(b);
      }
    } catch (_) { /* affordance is best-effort — never block hydration */ }

    // Step 16: Referred-by badge — surfaces the upstream relationship
    // so the rep knows this lead came in via a past customer's share
    // link. Falls back to the customerId when the name isn't set
    // (older referrals before Step 16's name capture).
    if (lead.referredByLeadId) {
      const badge = document.getElementById('referredByBadge');
      const nameEl = document.getElementById('referredByName');
      const link = document.getElementById('referredByLink');
      if (badge && nameEl && link) {
        nameEl.textContent = lead.referredByName
          || lead.referredByCustomerId
          || 'a past customer';
        link.href = '/pro/customer.html?id=' + encodeURIComponent(lead.referredByLeadId);
        badge.style.display = '';
      }
    }

    // Populate header
    const name = `${lead.firstName || ''} ${lead.lastName || ''}`.trim() || 'Unknown Customer';
    document.getElementById('customerName').textContent = name;
    
    const stageBadge = document.getElementById('customerStage');
    const stage = lead.stage || 'new';
    // 2026-09-15 (Kanban filter unification): was a hand-copied label map,
    // missing 'collections' (added the same day) — _stageLabel is already
    // imported from crm-stages.js at the top of this file (module scope),
    // so both this and the background-revalidate refresher below can call
    // it directly; the window.__STAGE_LABELS bridge object this used to
    // need (Wave 14, for that OTHER function's lack of module-scope access
    // to a locally-const'd map) is no longer necessary now that both call
    // sites reach the same imported function instead of a local copy.
    // window.stageLabel (defined above) reads the tenant's pipeline config; the
    // bare import normalizes an unknown custom key to 'new' → "New Lead".
    stageBadge.textContent = window.stageLabel(stage) || stage;
    stageBadge.className = 'stage-badge stage-' + stage.toLowerCase().replace(/[_\s]+/g, '-');
    _renderCancelWindowChip(lead);

    // ── Days-in-stage badge ──
    // Spec gap closed: shows how many days the lead has sat at the
    // current stage. Pulls from lead.stageStartedAt if present, otherwise
    // falls back to updatedAt (good-enough proxy until the stage-change
    // handler in crm.js writes the dedicated field). Hidden if we can't
    // resolve a date or the stage is terminal (closed/lost).
    // R3-2: shared timestamp coercion. Firestore Timestamps arrive as
    // plain {seconds,nanoseconds} objects (no .toDate()) on REST / portal /
    // bridged-lead reads, which new Date() can't parse — that silently
    // hid the days-in-stage badge and wedged "Last Updated" on "Loading…".
    // Coerce every shape: Timestamp, {seconds}/{_seconds}, Date, ISO, epoch.
    const tsToDate = (v) => {
      if (!v) return null;
      if (typeof v.toDate === 'function') return v.toDate();
      if (v instanceof Date) return isNaN(v) ? null : v;
      if (typeof v === 'object' && (typeof v.seconds === 'number' || typeof v._seconds === 'number')) {
        const secs = (typeof v.seconds === 'number') ? v.seconds : v._seconds;
        const d = new Date(secs * 1000);
        return isNaN(d) ? null : d;
      }
      const d = new Date(v);
      return isNaN(d) ? null : d;
    };
    // Globals Tranche 3 T3-C (2026-09-18): registry-only, not window — see the
    // Object.assign block at the end of this file for the rest of this edge.
    // tsToDate is re-created on every call (it's a closure over nothing, but
    // it's declared inside this render function, not at module scope), so
    // this line re-registers it each time, same as the old window assignment did.
    window.__NBD_CALL_REGISTRY = window.__NBD_CALL_REGISTRY || Object.create(null);
    window.__NBD_CALL_REGISTRY._nbdTsToDate = tsToDate;

    (function renderDaysInStage() {
      const badge = document.getElementById('daysInStageBadge');
      if (!badge) return;
      const isTerminal = stage === 'closed' || stage === 'lost' || stage === 'Complete' || stage === 'Lost';
      if (isTerminal) { badge.style.display = 'none'; return; }
      const ref = tsToDate(lead.stageStartedAt) || tsToDate(lead.updatedAt) || tsToDate(lead.createdAt);
      if (!ref) { badge.style.display = 'none'; return; }
      const today = new Date(); today.setHours(0,0,0,0);
      const refNorm = new Date(ref); refNorm.setHours(0,0,0,0);
      const days = Math.max(0, Math.floor((today - refNorm) / 86400000));
      badge.textContent = days === 0 ? 'Today' : days === 1 ? '1 day in stage' : days + ' days in stage';
      // Color escalates with stagnation: <3 muted, 3-7 amber, 8+ red.
      if (days >= 8) { badge.style.color = '#fff'; badge.style.background = 'rgba(220,38,38,.85)'; badge.style.borderColor = 'rgba(220,38,38,.95)'; }
      else if (days >= 3) { badge.style.color = '#fff'; badge.style.background = 'rgba(217,119,6,.75)'; badge.style.borderColor = 'rgba(217,119,6,.85)'; }
      else { badge.style.color = 'var(--m)'; badge.style.background = 'var(--s)'; badge.style.borderColor = 'var(--br)'; }
      badge.style.display = '';
    })();

    document.getElementById('customerAddress').textContent = lead.address || '—';
    window.ScriptLoader?.load?.('/pro/js/customer-record-flags.js?v=1')?.then(() => window.NBDRecordFlags?.paint());   // CRM-046/047
    document.getElementById('customerPhone').textContent = lead.phone || '—';
    document.getElementById('customerEmail').textContent = lead.email || '—';
    // Email unsubscribe badge + rep "Mark unsubscribed" (2026-09-22). Advisory
    // only — sendEmail refuses a commercial send to a suppressed address
    // whatever this shows.
    _renderEmailUnsubState(lead, id);
    _kickDocDrafts(lead, id);

    // Last updated indicator (R3-2: tsToDate handles plain {seconds} reads)
    const updatedAt = tsToDate(lead.updatedAt) || tsToDate(lead.createdAt);
    if (updatedAt) {
      const elapsed = Date.now() - updatedAt.getTime();
      const hours = Math.floor(elapsed / (1000 * 60 * 60));
      const days = Math.floor(hours / 24);
      let timeAgo = '';
      if (days > 0) timeAgo = `Updated ${days}d ago`;
      else if (hours > 0) timeAgo = `Updated ${hours}h ago`;
      else timeAgo = 'Updated recently';
      document.getElementById('lastUpdated').innerHTML = '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" class="cbx-ico14"><circle cx="10" cy="10" r="7"/><path d="M10 6v4l2.5 2.5"/></svg> ' + timeAgo;
    }
    
    // Contact links
    if (lead.phone) {
      // Audit CC: String() coerces non-string phones (number imports
      // are common — CSV that stored '1234567890' as numeric) so
      // .replace doesn't throw and break the whole customer-header
      // render for one bad data row.
      document.getElementById('callLink').href = `tel:${String(lead.phone).replace(/\D/g, '')}`;
    }
    if (lead.email) {
      document.getElementById('emailLink').href = `mailto:${lead.email}`;
    }

    // ── Communication auto-logging: wire quick-action buttons ──
    // Mark each anchor so the crm-snooze.js delegated logger skips it.
    // Two different reasons, both load-bearing:
    //   • callLink / emailLink / smsBookingLink have richer inline logging
    //     just below — the flag prevents a duplicate row.
    //   • contactCallBtn / contactTextBtn / contactEmailBtn dial the
    //     CONTRACTOR, not the customer, so no customer-communication row
    //     should be written for them at all. See the note further down.
    ['callLink','emailLink','smsBookingLink','contactCallBtn','contactTextBtn','contactEmailBtn'].forEach(i => {
      const el = document.getElementById(i);
      if (el) el.dataset.nbdLogSkip = '1';
    });
    // Header Call button
    const callBtn = document.getElementById('callLink');
    if (callBtn) {
      callBtn.onclick = () => {
        logCommunication(id, 'call', `Called ${lead.firstName || lead.name || 'customer'} at ${lead.phone || ''}`.trim());
      };
    }
    // Header Email button
    const emailBtn = document.getElementById('emailLink');
    if (emailBtn) {
      emailBtn.onclick = () => {
        logCommunication(id, 'email', `Opened email to ${lead.firstName || lead.name || 'customer'} (${lead.email || ''})`.trim());
      };
    }
    // Header SMS booking button
    // R6-3-2 (2026-10-07): the link is an <a href="sms:…"> with the booking
    // text written in, so a tap used to open Messages with no STOP / Do Not
    // Text / texting-hours check. Now the tap waits for the server's "ok to
    // text?" (phone-share.js checkText → phoneTextAction) and only then opens
    // Messages; a "no" — or a check that can't run — says why and opens
    // nothing. Wired once; reads the lead at TAP time.
    const smsBooking = document.getElementById('smsBookingLink');
    if (smsBooking && !smsBooking.dataset.nbdTextCheck) {
      smsBooking.dataset.nbdTextCheck = '1';
      smsBooking.addEventListener('click', async (ev) => {
        ev.preventDefault();
        const href = smsBooking.getAttribute('href') || '';
        if (!/^sms:\d/.test(href)) return;
        const cur = window._currentLead || lead;
        const leadId = window._customerId || id;
        const PS = window.NBDPhoneShare;
        let chk = null;
        try {
          chk = (PS && typeof PS.checkText === 'function') ? await PS.checkText({ phone: cur.phone, leadId }) : null;
        } catch (_) { chk = null; }
        if (!chk || chk.ok !== true) {
          if (typeof window.showToast === 'function') {
            window.showToast((chk && chk.reason) || 'Couldn’t check whether this customer can be texted — nothing was sent. Reload and try again.', 'error');
          }
          return;
        }
        logCommunication(leadId, 'sms', 'Sent booking link via SMS');
        window.location.href = href;
      });
    }
    // Contact section: NO communication logging, deliberately.
    //
    // #contactCallBtn / #contactTextBtn / #contactEmailBtn live in the
    // "CONTRACTOR INFO & QUICK CONTACT" panel (customer.html:1890-1904) and
    // dial the TENANT'S OWN number — setupContactTab() in customer-tasks-ui.js
    // stamps their hrefs from the brand phone/email, not from the lead.
    //
    // They used to carry onclick handlers logging "Called <customer> at
    // <lead.phone>" / "Texted ..." / "Opened email to ...". Tapping Call
    // dialled the contractor's own office line and recorded an outbound
    // customer conversation that never happened — at a number that was not
    // even the one dialled. Those rows are not inert: they surface in the
    // Overview timeline's Calls & Texts pill and feed the follow-up signals,
    // so the CRM's picture of "when did we last reach this customer" drifted
    // every time the page was used.
    //
    // The customer-facing equivalents are the HEADER buttons #callLink and
    // #emailLink, which resolve from lead.phone / lead.email above and keep
    // their loggers.
    //
    // The nbdLogSkip flag set above MUST stay on these three: without it the
    // capture-phase delegate in crm-snooze.js:458 matches any <a href="tel:">
    // and writes its own "Tapped call link / Contacted customer" row, which
    // is wrong here for the same reason.

    // Booking link buttons.
    //
    // Resolution now goes through booking-events.js. This block used to read
    // localStorage directly and fall back to `calSettings.username ||
    // 'nobigdeal'` with NO tenant check — the exact bug crm-portal-bridge.js's
    // _repBookingUrl() was fixed for ("a contractor who never configured
    // Cal.com texted his homeowner a link to the platform owner's calendar"),
    // missed one file over. A tenant with nothing configured now gets no
    // buttons at all rather than Joe's calendar.
    //
    // The stage gate was ['new','contacted','inspected'] compared against a
    // raw lead.stage, but the pipeline writes capitalised stages ('New',
    // 'Inspected', 'Estimate Sent') — so the buttons never appeared for
    // pipeline-created leads. Normalised, and widened: now that the calendar
    // carries more than one visit type, an estimate walkthrough is exactly
    // what a lead sitting at 'Estimate Sent' needs. Only finished/dead jobs
    // are excluded.
    const stageKey = String(stage || '').toLowerCase();
    const bookingClosed = stageKey === 'complete' || stageKey === 'closed' || stageKey === 'lost';
    const bookingOptions = (window.NBDBooking && window.NBDBooking.options()) || [];
    if (!bookingClosed && bookingOptions.length) {
      // Audit CC: String() coerces non-string firstName before .trim().
      const custName = String(lead.firstName || '').trim();
      const suggested = window.NBDBooking.suggest(lead);
      const initialKind = bookingOptions.some((o) => o.kind === suggested)
        ? suggested
        : bookingOptions[0].kind;

      const smsBtn = document.getElementById('smsBookingLink');
      const smsLabel = document.getElementById('smsBookingLabel');
      const copyBtn = document.getElementById('copyBookingBtn');
      const kindSel = document.getElementById('bookingKindSelect');

      // M1: NBD keeps 'Joe with No Big Deal Home Solutions'; a non-NBD tenant uses its
      // own smsSignOff, or its legalName if unset — never NBD's sign-off.
      const _bSms = (window._brand && (window._msgBrand || window._brand)()) || {};
      const _signOff = _bSms.smsSignOff || (((!_bSms.legalName && !_bSms.notPlatform) || _bSms.legalName === 'No Big Deal Home Solutions') ? 'Joe with No Big Deal Home Solutions' : _bSms.legalName);

      // One line per visit type, so the text reads like the thing being booked
      // instead of always offering "a free roof inspection".
      const ASK = {
        inspection: 'set up a free roof inspection',
        question:   'answer your roofing questions on a quick 15-minute call',
        adjuster:   'meet your insurance adjuster at the house',
        estimate:   'walk you through your estimate',
        gutters:    'get you a gutters and siding estimate',
        interior:   'get you an interior repair estimate',
        lexington:  'set up a free roof inspection'
      };

      const applyBookingKind = (kind) => {
        const opt = bookingOptions.find((o) => o.kind === kind) || bookingOptions[0];
        if (!opt) return;
        // Consumed by copyBookingLink() in customer-tasks-ui.js.
        window._bookingUrl = opt.url;
        window._bookingKind = opt.kind;
        window._bookingAsk = ASK[opt.kind] || ASK.inspection;
        window._bookingCustomerName = custName;

        if (smsLabel) smsLabel.textContent = bookingOptions.length > 1 ? 'Text This Link' : 'Text Booking Link';
        if (smsBtn && lead.phone) {
          // Audit CC: same defense as the call link above — phone may
          // arrive as a number from a CSV import.
          const cleanPhone = String(lead.phone).replace(/\D/g, '');
          const smsBody = encodeURIComponent(`Hey${custName ? ' ' + custName : ''}${_signOff ? ', this is ' + _signOff : ''}! I'd love to ${window._bookingAsk} at your convenience. Pick a time that works for you here: ${opt.url}`);
          smsBtn.href = `sms:${cleanPhone}?&body=${smsBody}`;
          smsBtn.style.display = '';
        }
        if (copyBtn) copyBtn.style.display = '';
      };

      // The picker only earns its space when there is a real choice — a
      // tenant with one configured slug sees the buttons and no dropdown.
      if (kindSel && bookingOptions.length > 1) {
        kindSel.innerHTML = '';
        bookingOptions.forEach((o) => {
          const el = document.createElement('option');
          el.value = o.kind;
          el.textContent = o.label;
          el.title = o.meta + ' — ' + o.blurb;
          if (o.kind === initialKind) el.selected = true;
          kindSel.appendChild(el);
        });
        kindSel.style.display = '';
        // CSP: script-src-attr 'none' — listener, never an on* attribute.
        kindSel.addEventListener('change', () => applyBookingKind(kindSel.value));
      }

      applyBookingKind(initialKind);
    }

    // Populate info
    // One money reader (customer-estimate-rows.js moneyValue): '$45,000' is 45000, not 45.
    const _jvNum = window.NBDCustomerEstimateRows?.moneyValue
      ? window.NBDCustomerEstimateRows.moneyValue(lead.jobValue)
      : (parseFloat(String(lead.jobValue ?? '').replace(/[^0-9.-]/g, '')) || 0);
    document.getElementById('infoJobValue').textContent = _jvNum ? `$${_jvNum.toLocaleString()}` : '—';
    document.getElementById('infoDamageType').textContent = lead.damageType || '—';
    document.getElementById('infoSource').textContent = lead.source || '—';
    // Drive folder link (approved additive field, CRM audit 2026-11-06,
    // CU-F07): an http(s) link opens in a new tab; anything else shows '—'.
    {
      const _dEl = document.getElementById('infoDriveFolder');
      const _dUrl = String(lead.driveFolderUrl || '').trim();
      if (_dEl) {
        _dEl.textContent = '';
        if (/^https?:\/\/[^\s]+$/i.test(_dUrl)) {
          const _a = document.createElement('a');
          _a.href = _dUrl; _a.target = '_blank'; _a.rel = 'noopener noreferrer'; _a.className = 'cbx-link';
          _a.textContent = 'Open Drive folder';
          _dEl.appendChild(_a);
        } else {
          _dEl.textContent = '—';
        }
      }
    }
    document.getElementById('infoCarrier').textContent = lead.insCarrier || lead.insuranceCarrier || '—';
    document.getElementById('infoClaimStatus').textContent = lead.claimStatus || '—';
    document.getElementById('infoFollowUp').textContent = lead.followUp || '—';

    // Job type — must stay in sync with JOB_TYPES in js/crm-stages.js.
    // Adding warranty + service here so the detail page displays them
    // correctly (previously they fell to '—').
    const jobType = lead.jobType || '';
    const jobTypeLabels = { 'insurance': 'Insurance', 'cash': 'Retail', 'finance': 'Finance', 'warranty': 'Warranty', 'service': 'Service', 'repair': 'Repair' };
    // J-041: Funding and Work Type beside the track, when set.
    const JC = window.NBDJobClass;
    const cls = JC ? [lead.fundingType && JC.fundingLabel(lead.fundingType), lead.workType && JC.workTypeLabel(lead.workType)].filter(Boolean) : [];
    document.getElementById('infoJobType').textContent = (jobTypeLabels[jobType] || jobType || '—') + (cls.length ? ' · ' + cls.join(' · ') : '');

    // Cover photo hero (RoofLink "Set Cover") — typeof-guarded: the
    // renderer lives in customer-tasks-ui.js and defer order can race
    // this module on a cold cache. Registry-only (Globals Tranche 3 T3-C,
    // 2026-09-18), not window.
    if (window.__NBD_CALL_REGISTRY && typeof window.__NBD_CALL_REGISTRY.renderCoverHero === 'function') {
      window.__NBD_CALL_REGISTRY.renderCoverHero(lead.coverPhotoUrl || null);
    }

    // Job checklist (RoofLink "View Checklist") — persisted check-off
    // state on lead.jobChecklist; same defer-race guard.
    if (window.JobChecklist?.render) {
      window.JobChecklist.render(lead);
    }

    // Insurance panel — rendered by ClaimPanel (js/claim-core.js): the
    // unified Claim Details card (deductible hero, synced status chip,
    // contact slots). Also show it when a claim status exists even if the
    // jobType was never flipped to insurance — a filed claim IS the signal.
    const isInsurance = jobType === 'insurance' || lead.insCarrier || lead.insuranceCarrier || lead.claimNumber
      || (lead.claimStatus && lead.claimStatus !== 'No Claim');
    if (isInsurance) {
      document.getElementById('insurancePanel').style.display = 'block';
      if (window.ClaimPanel?.render) {
        window.ClaimPanel.render('insurancePanel', lead);
      }
      // else: claim-core.js self-renders on parse (defer races the module).
    }

    // Warranty claim panel (2026-09-15) — renders nothing when the lead has
    // no open claim (the common case), so no visibility flag needed here.
    try { if (window.WarrantyClaim?.renderPanel) window.WarrantyClaim.renderPanel('warrantyClaimPanel', lead); } catch (e) { console.warn('Warranty claim panel render failed:', e.message); }

    // Finance panel
    const isFinance = jobType === 'finance' || lead.loanAmount || lead.softPullStatus;
    if (isFinance) {
      document.getElementById('financePanel').style.display = 'block';
      document.getElementById('infoFinanceCompany').textContent = lead.financeCompany || '—';
      document.getElementById('infoLoanAmount').textContent = lead.loanAmount ? '$' + parseFloat(lead.loanAmount).toLocaleString() : '—';
      document.getElementById('infoLoanStatus').textContent = lead.loanStatus || lead.softPullStatus || '—';
      const preQualLink = lead.preQualLink;
      if (preQualLink && /^https?:/i.test(String(preQualLink))) {
        const esc = window.nbdEsc || (s => String(s == null ? '' : s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])));
        document.getElementById('infoPreQualLink').innerHTML =
          `<a href="${esc(preQualLink)}" target="_blank" rel="noopener noreferrer" class="cbx-link">Open Link</a>`;
      }
    }

    // Notes now loaded from separate collection via loadNotes()

    // Stage progression button — see _nextStageFor() above (module-level
    // helper, shared with progressStage() itself) for why this used to be
    // a second hand-copied pipeline ladder and isn't anymore.
    window._currentStage = lead.stage || 'new';

    const _next = _nextStageFor(lead);
    if (_next) {
      const btn = document.getElementById('stageProgressBtn');
      btn.style.display = 'inline-flex';
      btn.textContent = `→ Move to ${_next.label}`;
    }

    // Load related data with individual error handling.
    // NBD-0308 (2026-12-15): these used to run one after another, so a slow
    // photo read held Notes on its "No notes yet" placeholder and the portal
    // sections on "Loading…" until it finished (or forever, if it hung).
    // They read different collections and paint different boxes, so they
    // now start together; each keeps its own catch.
    const _sectionLoads = [
      (async () => { try {
        await window.loadTimeline(id, lead);
      } catch (e) {
        console.error('Timeline load failed:', e); 
        document.getElementById('timelineList').innerHTML = '<div class="empty"><div class="empty-icon"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" class="cbx-ico13"><rect x="3" y="4" width="14" height="13" rx="1.5"/><path d="M3 8h14"/><path d="M7 2v4M13 2v4"/></svg></div>No activity yet</div>';
      } })(),
      // Load photos into BOTH the overview grid (#photoList) and the
      // phase-grouped grid (#photosByPhase, normally loaded later by
      // loadNewPortalSections below) — one call, one shared fetch (see
      // loadAllCustomerPhotos), instead of the two separate loaders each
      // running their own getDocs() for the same lead at different points in
      // this same page-load sequence. Fetching #photosByPhase's data here
      // also means it starts loading earlier than before (it used to wait
      // until loadNewPortalSections ran near the end of this function).
      (async () => { try { await loadAllCustomerPhotos(id); } catch (e) {
        console.error('Photos load failed:', e);
        var pl = document.getElementById('photoList');
        if (pl) pl.innerHTML = '<div class="empty"><div class="empty-icon">No photos yet</div></div>';
      } })(),
      // Documents. window.loadDocuments is customer-documents.js — it paints
      // the Overview list, the Generated and Uploaded panels, and the nav
      // count from one read of leads/{id}/documents, and renders its own
      // error state on failure (deliberately NOT an empty state, which is
      // what used to make a broken read look like a customer with no docs).
      // customer-documents.js is a defer script placed after this module, so it
      // waits for the page's scripts (_pageScriptsReady) like the panels below.
      (async () => { try { await _pageScriptsReady; await window.loadDocuments(id); }
        catch (e) { console.error('Documents load failed:', e); } })(),
      (async () => { try { await window.loadEstimates(id); }
        catch (e) { console.error('Estimates load failed:', e); } })(),
      (async () => { try { await window.loadNotes(id); }
        catch (e) { console.error('Notes load failed:', e); } })(),
    ];


    // NOTE: there was a "Render Lead Scoring panel" block here calling
    // window.LeadScoring.renderScorePanel(). lead-scoring.js only ever
    // EXPORTED that function as `renderPanel`, so the optional-chain check
    // was always falsy and #leadScoringPanel was an empty box on every
    // customer page, forever. Removed rather than renamed, deliberately:
    // lead-score.js / lead-score-panel.js is the newer engine, it already
    // renders the header chip and its own breakdown on this page, and it
    // computes a DIFFERENT number from a different factor set — so mounting
    // the old panel would have put two disagreeing 0-100 "lead scores" on
    // one screen. See the matching note in lead-scoring.js.

    // Profit Tracker cost panel and Insurance Claim Workflow (external
    // modules). NBD-0308: these used to run after the awaited loads above,
    // which gave their scripts time to load. They now wait for the page's
    // scripts instead (_pageScriptsReady), so they never find them missing.
    _sectionLoads.push((async () => {
      await _pageScriptsReady;
      try {
        if (window.ProfitTracker?.renderCostPanel) {
          window.ProfitTracker.renderCostPanel('profitPanel', id);
        }
      } catch (e) { console.warn('Profit panel render failed:', e.message); }
      try {
        if (window.InsuranceClaim?.renderClaimWorkflow) {
          window.InsuranceClaim.renderClaimWorkflow('insuranceClaimWorkflow', id);
        }
      } catch (e) { console.warn('Claim workflow render failed:', e.message); }
    })());

    // Load new portal sections (timeline, invoices, photos by phase, reports, documents, communication log)
    // Both live in customer-tasks-ui.js, registry-only (Globals Tranche 3
    // T3-C, 2026-09-18). Deliberately unguarded, as before: a missing entry
    // throws into this catch and skips BOTH, exactly like the old window calls.
    // NBD-0308: started alongside the loads above, not after them.
    // customer-tasks-ui.js is also placed after this module: wait for the page's scripts.
    _sectionLoads.push((async () => { await _pageScriptsReady; try {
      await window.__NBD_CALL_REGISTRY.loadNewPortalSections(id);
      // Setup contact tab
      window.__NBD_CALL_REGISTRY.setupContactTab(lead);
    } catch (e) { console.warn('Portal sections render failed:', e.message); } })());
    await Promise.allSettled(_sectionLoads);

  } catch (error) {
    console.error('Error loading customer data:', error);
    showError('Load Error', 'Could not load customer data');
  }
}

// Recently viewed tracking
function trackRecentlyViewed(leadId) {
  // Sweep Pass 4: this function was writing to localStorage key
  // 'nbd_recent_views' as an array of IDs, but dashboard.html's
  // renderRecentCustomers() reads from 'nbd_recent_customers' and
  // expects an array of {id, ts} objects. Two mismatches (key name +
  // shape) meant the Recent Customers dropdown in the dashboard topbar
  // was permanently empty even though this writer fired on every
  // customer-page visit. Now writes to the dashboard's expected key
  // and shape, so the dropdown finally populates.
  try {
    const KEY = 'nbd_recent_customers';
    let recent = JSON.parse(localStorage.getItem(KEY) || '[]');
    // Normalize: tolerate the legacy array-of-strings shape in case any
    // old browser has the prior format cached.
    recent = recent
      .map(r => (typeof r === 'string' ? { id: r } : r))
      .filter(r => r && r.id && r.id !== leadId);
    recent.unshift({ id: leadId, ts: Date.now() });
    recent = recent.slice(0, 10);
    localStorage.setItem(KEY, JSON.stringify(recent));
  } catch (e) {
    console.log('Could not track recent view');
  }
}

// ─────────────────────────────────────────────────────────────
// Communication auto-logging
// Creates a `communications` Firestore entry when the user calls,
// emails, or texts the customer from the customer page.
// ─────────────────────────────────────────────────────────────
async function logCommunication(leadId, type, content, extra = {}) {
  if (!leadId || !auth.currentUser) return null;
  try {
    const ref = await addDoc(collection(db, 'communications'), {
      leadId,
      userId: auth.currentUser.uid,
      type,                          // 'call' | 'email' | 'sms'
      direction: extra.direction || 'outbound',
      content: content || '',
      timestamp: serverTimestamp(),
      source: 'customer_page'
    });
    // Refresh timeline so the user sees the new entry right away
    if (window._customerId === leadId && window._leadDoc) {
      try { await loadTimeline(leadId, window._leadDoc); } catch(e){}
    }
    // Update lastContactedAt on the lead for follow-up logic
    try {
      await updateDoc(doc(db, 'leads', leadId), {
        lastContactedAt: serverTimestamp(),
        lastContactType: type
      });
    } catch(e){}
    return ref.id;
  } catch (err) {
    console.warn('Failed to log communication:', err);
    return null;
  }
}
// Registered in __NBD_CALL_REGISTRY at the end of this file (Globals
// Tranche 3 T3-C, 2026-09-18) — its one cross-file caller is
// customer-quick-action-bar.js's Comm Log tap listener (there are no inline
// handlers on this page; CSP forbids them). No longer a bare window global.

// Audit batch 7: load customer-side audit events for this lead and
// render them into #customerActivityList. Fire-and-forget alongside
// loadTimeline — telemetry, not load-bearing for the rest of the page.
async function loadCustomerActivity(leadId) {
  const listEl = document.getElementById('customerActivityList');
  if (!listEl) return;
  try {
    const snap = await getDocs(query(
      collection(db, 'customerAuditEvents'),
      where('leadId', '==', leadId),
      where('ownerUid', '==', auth.currentUser?.uid),
      orderBy('createdAt', 'desc'),
      limit(50)
    ));
    const events = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    if (events.length === 0) {
      listEl.innerHTML = '<div class="empty cbx-empty-pad">No activity yet. Activity appears here when the homeowner opens their portal link.</div>';
      return;
    }
    const ICON = {
      portal_open:    '🔓',
      photo_view:     '📷',
      estimate_view:  '📋',
      document_view:  '📄',
      photo_upload:   '⬆️',
    };
    const LABEL = {
      portal_open:    'Opened portal',
      photo_view:     'Viewed photo',
      estimate_view:  'Viewed estimate',
      document_view:  'Viewed document',
      photo_upload:   'Uploaded photo',
    };
    // Render-safety: escape every dynamic field before innerHTML. The local
    // fallback MUST also escape — an identity fallback (s => String(s)) is a
    // stored-XSS footgun if dom-safe.js ever fails to define window.nbdEsc first.
    // e.type/e.resourceId are server-written audit fields today, but this render
    // path is homeowner-activity data, so it stays on the escape-everything rule.
    const esc = window.nbdEsc || (s => String(s == null ? '' : s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])));
    listEl.innerHTML = events.map(e => {
      const t = e.createdAt && e.createdAt.toDate ? e.createdAt.toDate() : null;
      const when = t ? t.toLocaleString() : '';
      const icon = ICON[e.type] || '•';
      const label = LABEL[e.type] || esc(e.type);
      const detail = e.resourceId ? ' · <span class="cbx-m11b">' + esc(e.resourceId.slice(0, 32)) + '</span>' : '';
      return '<div class="cbx-act-row">' +
        '<span class="cbx-act-icon">' + icon + '</span>' +
        '<span class="cbx-act-label">' + label + detail + '</span>' +
        '<span class="cbx-act-time">' + esc(when) + '</span>' +
        '</div>';
    }).join('');
  } catch (e) {
    console.warn('[customer-activity] load failed:', e.message);
    listEl.innerHTML = '<div class="empty cbx-empty-pad">Activity unavailable.</div>';
  }
}
window.loadCustomerActivity = loadCustomerActivity;

async function loadTimeline(leadId, lead) {
  const timeline = [];
  // Audit batch 7: kick off the customer-activity load in parallel
  // (fire-and-forget — never blocks the timeline render).
  loadCustomerActivity(leadId).catch(() => {});

  // Load stage history
  if(lead.stageHistory && Array.isArray(lead.stageHistory)){
    // CRM-001 (2026-12-14): a board move wrote `at`/`by` and no
    // `timestamp`/`user`, so this read showed "System" dated the moment the
    // record was opened. stage-history-view.js reads both shapes and never
    // invents a time or an actor; with no time the row says so and sorts last.
    const _shCtx = { uid: (auth && auth.currentUser && auth.currentUser.uid) || null };
    lead.stageHistory.forEach(h => {
      const r = _stageHistoryRow(h, _shCtx);
      timeline.push({
        time: r.time || new Date(0),
        timeUnknown: !r.timeKnown,
        icon: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" class="cbx-ico13"><path d="M3 10a7 7 0 0112.9-3.7L17 5"/><path d="M17 10a7 7 0 01-12.9 3.7L3 15"/><path d="M17 2v3h-3M3 18v-3h3"/></svg>',
        title: `Stage: ${(h.from && window.stageLabel(h.from)) || h.from} → ${(h.to && window.stageLabel(h.to)) || h.to}`,
        desc: r.desc,
        type: 'stage'
      });
    });
  }


  // Lead created event
  if (lead.createdAt) {
    timeline.push({
      time: lead.createdAt?.toDate ? lead.createdAt.toDate() : new Date(lead.createdAt),
      icon: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" class="cbx-ico13"><circle cx="10" cy="10" r="7"/><circle cx="10" cy="10" r="4"/><circle cx="10" cy="10" r="1"/></svg>',
      title: 'Lead created',
      desc: `Source: ${lead.source || 'Unknown'}`,
      type: 'stage'
    });
  }

  // NBD-0308 (2026-12-15): the job's ONE schedule (Edit Info, the stage-move
  // sheet and Add Event's "job schedule" box all write it) shows here too.
  try {
    const SW = window.NBDScheduleWindow;
    const sd = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(lead.scheduledDate || ''));
    if (sd && SW && typeof SW.formatWindow === 'function') {
      const st = /^(\d{2}):(\d{2})$/.exec(String(lead.scheduledStart || ''));
      timeline.push({
        time: new Date(+sd[1], +sd[2] - 1, +sd[3], st ? +st[1] : 0, st ? +st[2] : 0),
        icon: '📅',
        title: 'Job scheduled',
        desc: SW.formatWindow(lead) || lead.scheduledDate,
        type: 'event'
      });
    }
  } catch (_) {}

  // Load tasks — UNIFIED store: leads/{leadId}/tasks subcollection (same
  // one the dashboard, notification bell, and quick-capture use; the old
  // top-level 'tasks' query couldn't see any of those). Docs may carry
  // `title` (customer page) or `text` (dashboard/quick-capture) — read
  // both. type:'event' docs are Add-Event entries, rendered as dated
  // 📅 milestones instead of checkable todos.
  try {
    const taskSnap = await getDocs(
      query(collection(db, 'leads', leadId, 'tasks'))
    );
    (await _overlayCallText(leadId, taskSnap.docs)).forEach(d => {
      const task = d.data();
      if (task.type === 'event') {
        const when = task.eventAt ? new Date(task.eventAt) : (task.createdAt?.toDate ? task.createdAt.toDate() : new Date());
        timeline.push({
          time: when,
          icon: '📅',
          title: task.title || task.text || 'Event',
          desc: (task.eventAt ? when.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '')
            + (task.notes ? ' — ' + task.notes : ''),
          type: 'event'
        });
        return;
      }
      timeline.push({
        time: task.createdAt?.toDate ? task.createdAt.toDate() : new Date(task.createdAt || Date.now()),
        icon: task.done ? '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="cbx-ico13"><path d="M4 10.5l4 4 8-9"/></svg>' : '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" class="cbx-ico13"><path d="M5 2h10v4l-3 3 3 3v4H5v-4l3-3-3-3V2z"/></svg>',
        title: task.title || task.text || 'Task',
        desc: task.dueDate || '',
        isTask: true,
        taskId: d.id,
        taskDone: task.done || false,
        type: 'task'
      });
    });
    // Jump-nav OPEN-task badge (RoofLink ToDo count) — done tasks and
    // Add-Event entries don't count.
    // Open tasks and upcoming events get their own block above the timeline,
    // where they can be done, rescheduled or deleted (wave-1 daily #8).
    if (window.NBDOpenTasks && typeof window.NBDOpenTasks.render === 'function') {
      window.NBDOpenTasks.render(leadId, taskSnap.docs.map(d => Object.assign({ id: d.id }, d.data() || {})));
    } else {
      console.warn('[customer] open-tasks block not loaded (customer-tasks-ui.js)');
    }
    if (typeof window.nbdNavCount === 'function') {
      window.nbdNavCount('navCountTasks',
        taskSnap.docs.filter(d => { const t = d.data() || {}; return !t.done && t.type !== 'event'; }).length);
    }
  } catch (e) {
    console.log('No tasks found for timeline');
  }

  // Appointments (Cal.com webhook writes /appointments with leadId +
  // startTime + title; manual events live in the tasks subcollection
  // above). Merged here so booked meetings finally show on the timeline.
  try {
    const uid0 = auth.currentUser?.uid;
    if (uid0) {
      const apptSnap = await getDocs(
        query(collection(db, 'appointments'), where('leadId', '==', leadId), where('userId', '==', uid0))
      );
      apptSnap.docs.forEach(d => {
        const a = d.data();
        const when = a.startTime?.toDate ? a.startTime.toDate() : (a.startTime ? new Date(a.startTime) : null);
        if (!when) return;
        // Past and still booked → say so (2026-10-03 data audit; same rule as
        // the Schedule view's "needs an outcome", smart-calendar.js).
        const _endMs = (a.endTime?.toDate ? a.endTime.toDate().getTime() : 0) || when.getTime();
        const _st = String(a.status || '').toLowerCase();
        const _needsOutcome = !a.outcome && (_st === 'booked' || _st === 'rescheduled') && _endMs < Date.now();
        timeline.push({
          time: when,
          icon: '📅',
          title: a.title || 'Appointment',
          desc: when.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
            + (a.status ? ' · ' + a.status : '') + (_needsOutcome ? ' · needs an outcome' : ''),
          type: 'event'
        });
      });
    }
  } catch (e) { /* appointments are optional — older tenants have none */ }

  // Load estimates (two-scope: owner + company reader — see _estimateQueryScopes)
  try {
    const estDocs = await _getEstimateDocsForLead(leadId);
    estDocs.forEach(d => {
      const est = d.data();
      if (est.createdAt) {
        timeline.push({
          time: est.createdAt?.toDate ? est.createdAt.toDate() : new Date(est.createdAt),
          icon: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" class="cbx-ico13"><rect x="4" y="3" width="12" height="14" rx="1.5"/><path d="M7 3V1.5h6V3"/><path d="M7 8h6M7 11h4"/></svg>',
          title: 'Estimate created',
          desc: est.amount ? `$${parseFloat(est.amount).toLocaleString()}` : 'Draft',
          type: 'document'
        });
      }
    });
  } catch (e) {
    console.log('No estimates found for timeline');
  }

  // Load photos for timeline
  try {
    const photoSnap = await getDocs(
      query(collection(db, 'photos'), ..._photoQueryScopes(leadId))
    );
    photoSnap.docs.forEach(d => {
      const photo = d.data();
      if (photo.uploadedAt) {
        timeline.push({
          time: photo.uploadedAt?.toDate ? photo.uploadedAt.toDate() : new Date(photo.uploadedAt),
          icon: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" class="cbx-ico13"><rect x="2" y="6" width="16" height="11" rx="1.5"/><circle cx="10" cy="11" r="3"/><path d="M7 6l1-3h4l1 3"/></svg>',
          title: 'Photo uploaded',
          desc: photo.category || 'Property photo',
          type: 'photo'
        });
      }
    });
  } catch (e) {
    console.log('No photos found for timeline');
  }

  // Load communications log (call/email/SMS entries from the quick-action buttons)
  try {
    const commSnap = await getDocs(
      query(collection(db, 'communications'), where('leadId', '==', leadId), where('userId', '==', auth.currentUser?.uid))
    );
    const COMM_ICONS = {
      call:  '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" class="cbx-ico13"><path d="M4 3h3l2 4-2.5 1.5A9 9 0 0011.5 13.5L13 11l4 2v3a1 1 0 01-1 1C8.4 17 3 11.6 3 4a1 1 0 011-1z"/></svg>',
      email: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" class="cbx-ico13"><rect x="2" y="4" width="16" height="12" rx="1.5"/><path d="M2 6l8 5 8-5"/></svg>',
      sms:   '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" class="cbx-ico13"><path d="M3 5h14v9h-4l-3 3-3-3H3V5z"/></svg>',
      // 'note' = a system/audit entry (e.g. a primary-estimate switch) rather
      // than an outbound call/email/sms; pencil icon + explicit title.
      note:  '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" class="cbx-ico13"><path d="M4 13.5V16h2.5l7-7L11 6.5l-7 7z"/><path d="M12.5 5l2.5 2.5"/></svg>'
    };
    const COMM_LABELS = { call: 'Called', email: 'Emailed', sms: 'Texted', note: 'Note' };
    commSnap.docs.forEach(d => {
      const c = d.data();
      const t = c.type || 'call';
      timeline.push({
        time: c.timestamp?.toDate ? c.timestamp.toDate() : new Date(c.timestamp || Date.now()),
        icon: COMM_ICONS[t] || COMM_ICONS.call,
        // Honor an explicit title when the writer set one (note/audit entries);
        // existing call/email/sms docs have no `title`, so they keep the old label.
        title: c.title || `${COMM_LABELS[t] || 'Contacted'} ${c.direction === 'inbound' ? 'from' : ''} customer`,
        desc: c.content || c.note || '',
        // Don't flatten every comm doc to 'communication': setPrimaryEstimate
        // writes its audit row here as type:'note', and the Notes filter pill
        // matches on data-type, so flattening hid those rows under Calls/Texts.
        type: (t === 'note' ? 'note' : 'communication')
      });
    });
  } catch (e) {
    console.log('No communications found for timeline');
  }

  // Thursday (Bland AI receptionist) calls attached to this lead
  // (functions/integrations/thursday.js). Same two-scope read as estimates:
  // own-userId always, companyId added for company readers — the
  // thursday_calls rule only proves a team read when the query carries the
  // caller's companyId. Rendered under "Calls & Texts" (data-type
  // communication); title/desc go through esc() below like every row.
  try {
    const claims = window._userClaims || {};
    const scopes = [[where('leadId', '==', leadId), where('userId', '==', auth.currentUser?.uid)]];
    if (['company_admin', 'manager', 'viewer'].includes(claims.role || '') && claims.companyId) {
      scopes.push([where('leadId', '==', leadId), where('companyId', '==', claims.companyId)]);
    }
    const seen = new Set();
    // Call to Close Q11 (2026-11-09): a viewer cannot read thursday_calls.
    if ((claims.role || '') !== 'viewer') for (const scope of scopes) {
      const snap = await getDocs(query(collection(db, 'thursday_calls'), ...scope));
      snap.docs.forEach(d => {
        if (seen.has(d.id)) return;
        seen.add(d.id);
        const c = d.data();
        const when = c.startedAt?.toDate ? c.startedAt.toDate() : (c.createdAt?.toDate ? c.createdAt.toDate() : new Date());
        timeline.push({
          time: when,
          icon: '📞',
          title: 'Thursday took a call' + (c.urgent ? ' — URGENT' : '') + (c.route && c.route.action === 'possible_match' ? ' (possible match)' : ''),
          // Q11 (2026-11-09): the call's notes (issue, urgent reason, best time,
          // carrier, claim #) live on the call now, not on lead.notes.
          desc: (typeof c.callNotes === 'string' && c.callNotes.trim()) ? c.callNotes.trim().replace(/\s*\n\s*/g, ' · ') : (c.issue || (c.call && c.call.summary) || ''),
          type: 'communication'
        });
      });
    }
  } catch (e) {
    console.log('No Thursday calls for timeline');
  }

  // Jo's own phone calls and texts (Call Center, 2026-10-03): the AI
  // summary of each noted call / day of texts, filed by the server as
  // leads/{id}/activity/cube-* and sms-*. js/call-timeline.js picks only
  // those (thursday-* above and the rest come from their own sources).
  // Summaries are AI output from customer speech: plain strings, escaped
  // by the renderer below like every other row.
  try {
    const CT = window.NBDCallTimeline;
    if (CT) {
      const actSnap = await CT.activityDocs(window, db, leadId);
      actSnap.docs.forEach(d => {
        const row = CT.fromActivity(d.id, d.data());
        if (row) timeline.push(Object.assign(row, { icon: row.icon || (row.kind === 'text' ? '💬' : '📞'), callEntry: row.kind === 'call' || row.kind === 'text' }));
      });
    }
  } catch (e) {
    console.log('No call activity for timeline');
  }

  // Load notes. The Notes filter pill matched data-type="note", but this
  // function never queried /notes — clicking Notes emptied the timeline and
  // told the rep the customer had none while the Notes panel beside it was
  // full. Mirrors _gatherTimelineForReport's notes block: leadId only, no
  // author filter, so a manager's note on a rep's lead shows too (the /notes
  // rule authorizes by parent lead ownership / same company).
  try {
    const noteSnap = await getDocs(
      query(collection(db, 'notes'), where('leadId', '==', leadId))
    );
    noteSnap.docs.forEach(d => {
      const n = d.data();
      // A payment's line (payment-timeline.js) carries a one-tap "Send
      // receipt" until its receipt is sent (2026-10-04). Nothing is emailed
      // when the payment is recorded. A legacy line keyed by a content hash
      // (paymentId === the note id) cannot name its payment — no button.
      const _rcpt = (n.type === 'payment' && n.invoiceId && n.paymentId && n.paymentId !== d.id && !n.receiptSentAt)
        ? { invoiceId: String(n.invoiceId), key: String(n.paymentId) } : null;
      timeline.push({
        time: n.createdAt?.toDate ? n.createdAt.toDate() : new Date(n.createdAt || Date.now()),
        icon: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" class="cbx-ico13"><path d="M4 13.5V16h2.5l7-7L11 6.5l-7 7z"/><path d="M12.5 5l2.5 2.5"/></svg>',
        title: 'Note added',
        desc: (n.text || '').substring(0, 200),
        type: 'note',
        receipt: _rcpt
      });
    });
  } catch (e) {
    console.log('No notes found for timeline');
  }

  // Sort by time (newest first)
  timeline.sort((a, b) => b.time - a.time);

  // Render. `item.icon` is a hardcoded SVG literal built above; every other
  // field is potentially user-controlled (title, desc from lead notes /
  // communication content) so it MUST be escaped before innerHTML assignment.
  const esc = window.nbdEsc || (s => String(s == null ? '' : s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])));
  const html = timeline.map(item => {
    const dtype = esc(item.type || 'note');
    if (item.isTask) {
      return `
        <div class="timeline-item nbd-tl-task cbx-pointer" data-type="${dtype}" data-task-id="${esc(item.taskId)}" data-task-done="${item.taskDone ? '1' : '0'}">
          <div class="timeline-icon">${item.icon}</div>
          <div class="timeline-content">
            <div class="timeline-title cbx-row8">
              <input type="checkbox" ${item.taskDone ? 'checked' : ''} class="nbd-tl-task-check cbx-check" data-task-id="${esc(item.taskId)}" aria-label="Mark done: ${esc(item.title || 'task')}"
               >
              <span style="${item.taskDone ? 'text-decoration:line-through;opacity:0.6;' : ''}">${esc(item.title)}</span>
            </div>
            <div class="timeline-desc" style="${item.taskDone ? 'text-decoration:line-through;opacity:0.6;' : ''}">${esc(item.desc)}</div>
            <div class="timeline-time">${esc(item.time.toLocaleString())}</div>
          </div>
        </div>
      `;
    } else {
      return `
        <div class="timeline-item${item.callEntry ? ' nbd-tl-call' : ''}" data-type="${dtype}">
          <div class="timeline-icon">${item.icon}</div>
          <div class="timeline-content">
            <div class="timeline-title">${esc(item.title)}</div>
            <div class="timeline-desc">${esc(item.desc)}</div>
            <div class="timeline-time">${esc(item.timeUnknown ? _stageHistoryTimeText(null) : item.time.toLocaleString())}</div>
            ${item.receipt ? `<button type="button" class="doc-btn tl-send-receipt" data-send-receipt data-action="NBDCustomerInvoices.sendReceipt" data-arg="${esc(item.receipt.invoiceId)}" data-arg2="${esc(item.receipt.key)}">✉️ Send receipt</button>` : ''}
            ${item.vb ? `<button type="button" class="doc-btn tl-row-btn" data-action="nbdVisitBrief" data-arg="${esc(item.vb[0])}" data-arg2="${esc(item.vb[1])}" aria-label="Brief this walkthrough from ${esc(item.time.toLocaleString())}">Brief this walkthrough</button>` : ''}
          </div>
        </div>
      `;
    }
  }).join('');

  document.getElementById('timelineList').innerHTML = html ||
    '<div class="empty"><div class="empty-icon"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" class="cbx-ico13"><rect x="3" y="4" width="14" height="13" rx="1.5"/><path d="M3 8h14"/><path d="M7 2v4M13 2v4"/></svg></div><div class="cbx-mb10">No activity yet</div><button class="btn btn-orange cbx-slow-btn" data-action="openTaskModal"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" class="cbx-ico12"><path d="M10 4v12M4 10h12"/></svg> Add First Task</button></div>';

  // Wire task toggles via event listeners rather than inline onclick.
  const tlListEl = document.getElementById('timelineList');
  tlListEl.querySelectorAll('.nbd-tl-task').forEach(row => {
    row.addEventListener('click', (ev) => {
      // Ignore clicks on the checkbox itself — handled below.
      if (ev.target.closest('.nbd-tl-task-check')) return;
      const id = row.dataset.taskId;
      const done = row.dataset.taskDone === '1';
      if (id) toggleTask(id, !done);
    });
  });
  tlListEl.querySelectorAll('.nbd-tl-task-check').forEach(cb => {
    cb.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const id = cb.dataset.taskId;
      if (id) toggleTask(id, !cb.checked);
    });
  });

  // Apply collapse (show only last 5 by default)
  window._tlCollapsed = true;
  window._tlActiveFilter = 'all';
  applyTimelineCollapse();
}

// Customer-overview photo strip: 25-cap with "Show all" toggle + drag
// reorder. Photos are sorted by an integer `order` field if present
// (set by drag-reorder); fall back to uploadedAt for legacy photos.
window.PHOTO_OVERVIEW_CAP = 25;
window._customerPhotosExpanded = false;

function nbdComparePhotos(a, b) {
  // Sort by .order if either side has it; integer ascending puts the
  // user's drag-rearranged sequence first. Photos without .order fall
  // back to uploadedAt timestamp (newest first), so legacy photos
  // still render in a sensible order until the user drags them.
  var ao = (typeof a.order === 'number') ? a.order : null;
  var bo = (typeof b.order === 'number') ? b.order : null;
  if (ao !== null && bo !== null) return ao - bo;
  if (ao !== null) return -1;
  if (bo !== null) return 1;
  // Fallback: newest first (Firestore Timestamp or numeric millis).
  var at = a.uploadedAt && a.uploadedAt.toMillis ? a.uploadedAt.toMillis() : Number(a.uploadedAt) || 0;
  var bt = b.uploadedAt && b.uploadedAt.toMillis ? b.uploadedAt.toMillis() : Number(b.uploadedAt) || 0;
  return bt - at;
}

window.toggleCustomerPhotosExpanded = function() {
  window._customerPhotosExpanded = !window._customerPhotosExpanded;
  renderCustomerPhotoStrip();
};

toggleCustomerPhotoReorder = function() {
  var on = document.body.classList.toggle('nbd-photo-reorder');
  var btn = document.getElementById('nbdReorderToggle');
  if (btn) {
    btn.classList.toggle('active', on);
    btn.textContent = on ? 'Done reordering' : 'Reorder';
  }
};

// Persists the current order of window._customerPhotos by writing an
// integer .order field on every photo doc. One writeBatch round-trip
// for the whole sequence — same pattern as the multi-select feature.
async function persistCustomerPhotoOrder() {
  if (!window.writeBatch || !window.db || !window.doc) return;
  var photos = window._customerPhotos || [];
  if (!photos.length) return;
  try {
    var batch = window.writeBatch(window.db);
    for (var i = 0; i < photos.length; i++) {
      var p = photos[i];
      p.order = i;
      batch.update(window.doc(window.db, 'photos', p.id), { order: i });
    }
    await batch.commit();
    if (window.showToast) window.showToast('Photo order saved', 'success');
  } catch (err) {
    console.error('Photo reorder save failed:', err);
    if (window.showToast) window.showToast('Couldn\'t save order: ' + (err && err.message || 'unknown'), 'error');
  }
}

function renderCustomerPhotoStrip() {
  var photos = window._customerPhotos || [];
  var listEl = document.getElementById('photoList');
  if (!listEl) return;

  if (photos.length === 0) {
    listEl.innerHTML = '<div class="upload-zone" data-action="openUploadModal">'
      + '<div class="upload-icon"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" class="cbx-ico32"><rect x="2" y="6" width="16" height="11" rx="1.5"/><circle cx="10" cy="11" r="3"/><path d="M7 6l1-3h4l1 3"/></svg></div>'
      + '<div class="upload-text">No photos yet</div>'
      + '<div class="upload-hint">Click to upload your first photo</div></div>';
    return;
  }

  var esc = window.nbdEsc || (function(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]});});
  var cap = window.PHOTO_OVERVIEW_CAP;
  var expanded = !!window._customerPhotosExpanded;
  var visible = (expanded || photos.length <= cap) ? photos : photos.slice(0, cap);
  var hidden = photos.length - visible.length;

  var html = '<div class="photo-grid">';
  for (var i = 0; i < visible.length; i++) {
    var photo = visible[i];
    var imgAttrs = (window.buildPhotoImgAttrs || function(p, e){
      var u = /^https?:/i.test(String(p.url || '')) ? p.url : '';
      return 'src="' + e(u) + '"';
    })(photo, esc, { sizes: '160px' });
    html += '<div class="photo-item nbd-photo-item" draggable="true" data-photo-id="' + esc(photo.id) + '" data-photo-idx="' + i + '">'
         + '<img ' + imgAttrs + ' alt="Property photo" referrerpolicy="no-referrer" loading="lazy" decoding="async">'
         + '</div>';
  }
  html += '</div>';

  if (photos.length > cap) {
    var label = expanded ? ('Show first ' + cap) : ('Show all ' + photos.length);
    html += '<button type="button" class="nbd-photo-show-all-btn" data-action="toggleCustomerPhotosExpanded">'
         + label + ' (' + photos.length + ' total)</button>';
  }

  html += '<div class="cbx-photo-actions">'
       + '<button class="btn btn-orange cbx-flex1" data-action="openUploadModal">📤 Upload More</button>'
       + '<button class="btn cbx-btn-report" data-action="generatePhotoReport" data-pass-customer-id="true">📋 Generate Report</button>'
       // QA wiring audit 2026-07-27: NO data-action here. The Tranche-1
       // globals cleanup made toggleCustomerPhotoReorder module-local (and
       // a tripwire test bans re-windowing it), but the page delegate
       // resolves data-action names on WINDOW — so this button was a
       // silent console.error, dead on every customer photo gallery. It
       // now binds inside attachCustomerPhotoStripHandlers below, module
       // scope end to end.
       + '<button type="button" class="nbd-photo-reorder-btn" id="nbdReorderToggle">Reorder</button>'
       + '</div>';

  listEl.innerHTML = html;
  attachCustomerPhotoStripHandlers();
}

function attachCustomerPhotoStripHandlers() {
  var listEl = document.getElementById('photoList');
  if (!listEl || listEl.dataset.nbdDelegated === '1') return;
  listEl.dataset.nbdDelegated = '1';

  // Click → open editor or lightbox (suppressed in reorder mode).
  listEl.addEventListener('click', function(ev) {
    // Reorder toggle — handled here (module scope) because the function
    // is module-local and the page's data-action delegate only resolves
    // window names. Fires in AND out of reorder mode (it's the exit too).
    if (ev.target.closest && ev.target.closest('#nbdReorderToggle')) {
      toggleCustomerPhotoReorder();
      return;
    }
    if (document.body.classList.contains('nbd-photo-reorder')) return;
    var tile = ev.target.closest('.nbd-photo-item');
    if (!tile) return;
    var idx = Number(tile.dataset.photoIdx);
    var photo = (window._customerPhotos || [])[idx];
    if (!photo) return;
    if (window.NBDPhotoEditor && /^https?:/i.test(photo.url || '')) {
      window.NBDPhotoEditor.open(photo.url, photo.id, window._customerId);
    } else if (typeof openLightbox === 'function') {
      openLightbox(idx);
    }
  });

  // HTML5 drag-and-drop reorder. Persists once on drop. We track the
  // dragged photo by id so the visible-vs-full slice doesn't matter:
  // dragging a tile in the first 25 reorders within the first 25;
  // expanding to all-N enables full reordering.
  var dragId = null;
  listEl.addEventListener('dragstart', function(ev) {
    if (!document.body.classList.contains('nbd-photo-reorder')) { ev.preventDefault(); return; }
    var tile = ev.target.closest('.nbd-photo-item');
    if (!tile) return;
    dragId = tile.dataset.photoId;
    tile.classList.add('is-dragging');
    try { ev.dataTransfer.effectAllowed = 'move'; ev.dataTransfer.setData('text/plain', dragId); } catch(_) {}
  });
  listEl.addEventListener('dragend', function(ev) {
    var tile = ev.target.closest('.nbd-photo-item');
    if (tile) tile.classList.remove('is-dragging');
    listEl.querySelectorAll('.drop-before, .drop-after').forEach(function(t){ t.classList.remove('drop-before','drop-after'); });
    dragId = null;
  });
  listEl.addEventListener('dragover', function(ev) {
    if (!document.body.classList.contains('nbd-photo-reorder')) return;
    var tile = ev.target.closest('.nbd-photo-item');
    if (!tile || !dragId || tile.dataset.photoId === dragId) return;
    ev.preventDefault();
    listEl.querySelectorAll('.drop-before, .drop-after').forEach(function(t){ t.classList.remove('drop-before','drop-after'); });
    var rect = tile.getBoundingClientRect();
    var before = (ev.clientX - rect.left) < (rect.width / 2);
    tile.classList.add(before ? 'drop-before' : 'drop-after');
  });
  listEl.addEventListener('drop', function(ev) {
    if (!document.body.classList.contains('nbd-photo-reorder')) return;
    var tile = ev.target.closest('.nbd-photo-item');
    if (!tile || !dragId) return;
    ev.preventDefault();
    var targetId = tile.dataset.photoId;
    if (targetId === dragId) return;
    var arr = window._customerPhotos || [];
    var fromIdx = arr.findIndex(function(p){ return p.id === dragId; });
    var toIdx = arr.findIndex(function(p){ return p.id === targetId; });
    if (fromIdx < 0 || toIdx < 0) return;
    var rect = tile.getBoundingClientRect();
    var before = (ev.clientX - rect.left) < (rect.width / 2);
    var insertAt = before ? toIdx : toIdx + 1;
    var moved = arr.splice(fromIdx, 1)[0];
    if (fromIdx < insertAt) insertAt -= 1;
    arr.splice(insertAt, 0, moved);
    listEl.querySelectorAll('.drop-before, .drop-after').forEach(function(t){ t.classList.remove('drop-before','drop-after'); });
    renderCustomerPhotoStrip();
    persistCustomerPhotoOrder();
  });
}


// Team visibility (2026-07): photo queries drop the userId filter when a
// company reader (company_admin/manager/viewer) is viewing a lead in their
// tenant — the photos rules' docLeadInMyCompany clause makes the
// leadId-only list query provable, so a manager opening a teammate's
// customer page gets the gallery instead of an empty grid. Everyone else
// keeps the classic owner-scoped pair (provable under isOwner).
function _photoQueryScopes(leadId) {
  const claims = window._userClaims || {};
  const lead = window._currentLead || {};
  const teamReader = ['company_admin', 'manager', 'viewer'].includes(claims.role || '')
    && !!claims.companyId
    && lead.userId && window._user && lead.userId !== window._user.uid;
  return teamReader
    ? [where('leadId', '==', leadId)]
    : [where('leadId', '==', leadId), where('userId', '==', auth.currentUser?.uid)];
}
// Exported so the non-module scripts run the SAME scoping rather than a fourth
// hand-rolled copy of it. photo-report.js queried leadId+userId directly, so a
// manager generating a report on a teammate's lead got zero rows back and was
// told "No photos found for this lead — upload some first" while the gallery
// right behind the modal showed every one of them.
// `where` here is the same binding assigned to window.where at :68, so the
// constraints these return are interchangeable with window.query on this page.
window._photoQueryScopes = _photoQueryScopes;

// Shared raw fetch (2026-09-17): loadPhotos() (#photoList, below) and
// customer-tasks-ui.js's loadPhotosByPhase() (#photosByPhase) each ran
// their own independent getDocs() against the identical
// _photoQueryScopes(leadId) query — every lifecycle event that needs both
// views (page open, upload complete) cost two Firestore reads for the same
// data. In-flight de-dup below collapses genuinely concurrent callers —
// loadAllCustomerPhotos() further down is the only caller that fires both
// at once — into one real fetch. loadPhotos() and loadPhotosByPhase() keep
// their own independent transform, render, and (for the phase grid)
// IndexedDB cache untouched, so calling either alone — the delete-refresh
// call sites in customer-tasks-ui.js do exactly this — behaves exactly as
// before.
const _inflightPhotoFetch = new Map();
function _fetchPhotosRaw(leadId) {
  const uid = auth.currentUser?.uid;
  if (!uid) return Promise.resolve([]);
  const key = uid + ':' + leadId;
  if (_inflightPhotoFetch.has(key)) return _inflightPhotoFetch.get(key);
  const run = (async () => {
    const snap = await getDocs(query(collection(db, 'photos'), ..._photoQueryScopes(leadId)));
    return snap.docs.map(d => ({ id: d.id, ...d.data() }));
  })();
  _inflightPhotoFetch.set(key, run);
  // .then(cleanup, cleanup), not .finally(cleanup): .finally()'s derived
  // promise re-rejects when `run` rejects, and since nothing awaits that
  // derived promise, a failed fetch would surface as an unhandled
  // rejection. Passing the same cleanup as BOTH handlers here runs it
  // either way while letting the derived promise settle (fulfilled), not
  // reject — `run` itself (returned below) still carries the real
  // success/failure to whichever caller awaits it.
  const cleanup = () => { if (_inflightPhotoFetch.get(key) === run) _inflightPhotoFetch.delete(key); };
  run.then(cleanup, cleanup);
  return run;
}
// Registered in __NBD_CALL_REGISTRY at the end of this file (Globals
// Tranche 3 T3-C, 2026-09-18) — customer-tasks-ui.js's loadPhotosByPhase()
// reads it from there now, no longer a bare window global.

// Team visibility for ESTIMATES (audit 2026-08-02): the three estimate reads
// on this page hard-scoped to the signed-in uid, so a company_admin/manager
// opening a rep's job saw "No estimates yet" — while the dashboard shell
// already runs the two-scope shape (dashboard-bootstrap loadEstimates). The
// /estimates rule only proves a team read when the query carries
// companyId == the caller's claim, so unlike photos the leadId-only form
// isn't usable here: own-userId scope ALWAYS runs (covers legacy
// pre-companyId docs), company scope is added for company readers, results
// dedupe by doc id.
function _estimateQueryScopes(leadId) {
  const claims = window._userClaims || {};
  const scopes = [[where('leadId', '==', leadId), where('userId', '==', auth.currentUser?.uid)]];
  if (['company_admin', 'manager', 'viewer'].includes(claims.role || '') && claims.companyId) {
    scopes.push([where('leadId', '==', leadId), where('companyId', '==', claims.companyId)]);
  }
  return scopes;
}

async function _getEstimateDocsForLead(leadId) {
  const byId = new Map();
  for (const scope of _estimateQueryScopes(leadId)) {
    const snap = await getDocs(query(collection(db, 'estimates'), ...scope));
    snap.docs.forEach(d => { if (!byId.has(d.id)) byId.set(d.id, d); });
  }
  return [...byId.values()];
}

async function loadPhotos(leadId) {
  try {
    const raw = await _fetchPhotosRaw(leadId);

    if (!raw.length) {
      window._customerPhotos = [];
      renderCustomerPhotoStrip();
      try { if (window.JobCloseout) window.JobCloseout.render(window._currentLead, { photosLoaded: true }); } catch (_) {}
      return;
    }

    // .slice() before sorting: a concurrent loadPhotosByPhase() call for the
    // same lead can be awaiting this SAME in-flight promise (see
    // _fetchPhotosRaw), so `raw` may be a shared array reference — sorting
    // in place would reorder the array out from under that other caller.
    window._customerPhotos = raw.slice().sort(nbdComparePhotos);

    renderCustomerPhotoStrip();
    try { if (window.JobCloseout) window.JobCloseout.render(window._currentLead, { photosLoaded: true }); } catch (_) {}
  } catch (e) {
    console.error('Error loading photos:', e);
    document.getElementById('photoList').innerHTML = `
      <div class="upload-zone" data-action="openUploadModal">
        <div class="upload-icon"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" class="cbx-ico32"><rect x="2" y="6" width="16" height="11" rx="1.5"/><circle cx="10" cy="11" r="3"/><path d="M7 6l1-3h4l1 3"/></svg></div>
        <div class="upload-text">Click to upload photos</div>
      </div>`;
  }
}
// customer-tasks-ui.js's delete handlers call this to refresh #photoList
// after removing a photo from the phase grid — it's module-scoped here and
// customer-tasks-ui.js is a separate classic script, so it needs a bridge
// (2026-09-17: a bare `loadPhotos(...)` call there threw ReferenceError
// every time, silently swallowed by an empty catch block). Registered in
// __NBD_CALL_REGISTRY at the end of this file (Globals Tranche 3 T3-C,
// 2026-09-18), no longer a bare window global.

// The only genuinely concurrent caller of loadPhotos()/loadPhotosByPhase() —
// used at the two lifecycle points where a homeowner/rep needs BOTH
// #photoList and #photosByPhase to reflect the same event (initial page
// load, upload complete), so _fetchPhotosRaw's in-flight de-dup actually
// collapses to one getDocs() here. Delete-refresh call sites intentionally
// keep calling loadPhotos()/loadPhotosByPhase() standalone — they only ever
// need one side refreshed, and de-dup is a no-op (harmless) when nothing
// else is concurrently fetching the same lead's photos.
async function loadAllCustomerPhotos(leadId) {
  // loadPhotosByPhase lives in customer-tasks-ui.js — registry-only (Globals
  // Tranche 3 T3-C, 2026-09-18), not window. Absent → skip that side only.
  await Promise.all([
    loadPhotos(leadId),
    (window.__NBD_CALL_REGISTRY && typeof window.__NBD_CALL_REGISTRY.loadPhotosByPhase === 'function')
      ? window.__NBD_CALL_REGISTRY.loadPhotosByPhase(leadId) : Promise.resolve(),
  ]);
}
window.loadAllCustomerPhotos = loadAllCustomerPhotos;



// Rep picks which of a lead's estimates drives the pipeline job value.
// Writes the SAME 3-field shape #1036's revision branch uses
// (dashboard-bootstrap.module.js:3194) — jobValue/primaryEstimateId/
// lastEstimateAt — and deliberately does NOT touch stage: switching primary
// on an existing lead is not a funnel event (only CREATING the first estimate
// bumps new→contacted). Leads have no snapshot listener, so the refresh is
// manual and mirrors customer-edit-modal.js.
async function setPrimaryEstimate(estId) {
  const est = (window._customerEstimates || []).find(e => e.id === estId);
  const leadId = window._customerId;
  if (!est || !leadId) return;
  const current = window._currentLead || window._leadDoc || {};
  if (String(current.primaryEstimateId || '') === String(estId)) {
    if (typeof showToast === 'function') showToast('That estimate is already primary', 'info');
    return;
  }
  // Money + label come from the shared two-shape readers. Reading grandTotal
  // alone was a data-loss bug: Classic docs (title/amount|total/lineItems —
  // including everything the page's own Log Estimate modal writes) rendered
  // $14,500 in the row beside this button while newVal computed 0, so the rep
  // got the "$0" confirm and, clicking through, wrote jobValue:0 over a live
  // deal. customer-estimate-rows.js is loaded on customer.html; the inline
  // fallback mirrors its ladder so a missing script can't resurrect the $0 write.
  const _rowsApi = window.NBDCustomerEstimateRows || {};
  const newVal = typeof _rowsApi.estimateValue === 'function'
    ? _rowsApi.estimateValue(est)
    : Number(est.grandTotal != null ? est.grandTotal : est.total != null ? est.total : est.amount) || 0;
  const oldVal = Number(current.jobValue) || 0;
  const estName = typeof _rowsApi.estimateName === 'function'
    ? _rowsApi.estimateName(est)
    : (est.title || est.name || est.addr || 'Estimate');
  // Validate: a Draft/$0 estimate would zero out the lead's job value —
  // confirm before letting a rep silently shrink a live deal.
  if (newVal <= 0) {
    const ask = window.nbdConfirm || (m => Promise.resolve(window.confirm(m)));
    const ok = await ask('This estimate has no dollar value yet — set it as primary and make the lead job value $0?');
    if (!ok) return;
  }
  try {
    await updateDoc(doc(db, 'leads', leadId), {
      jobValue: newVal,
      primaryEstimateId: estId,
      lastEstimateAt: serverTimestamp(),
    });
    // Audit trail on the customer timeline. `communications` is the timeline's
    // note store (see loadTimeline's comm section); a 'note'-typed entry with an
    // explicit title renders as a proper activity row.
    try {
      const fmt = (n) => '$' + Number(n || 0).toLocaleString();
      await addDoc(collection(db, 'communications'), {
        leadId,
        userId: auth.currentUser?.uid,
        type: 'note',
        title: 'Job value updated',
        content: `Primary estimate set to "${estName}" — job value ${fmt(oldVal)} → ${fmt(newVal)}`,
        timestamp: serverTimestamp(),
        source: 'primary_switch',
      });
    } catch (logErr) { console.warn('primary-switch audit log failed:', logErr); }
    // Live refresh — no leads snapshot listener exists, so update the in-memory
    // lead globals + header cell + profit panel exactly like customer-edit-modal.js.
    if (window._currentLead) Object.assign(window._currentLead, { primaryEstimateId: estId, jobValue: newVal });
    if (window._leadDoc) Object.assign(window._leadDoc, { primaryEstimateId: estId, jobValue: newVal });
    const jv = document.getElementById('infoJobValue');
    if (jv) jv.textContent = newVal ? '$' + newVal.toLocaleString() : '—';
    if (window.ProfitTracker && typeof window.ProfitTracker.renderCostPanel === 'function') {
      try { window.ProfitTracker.renderCostPanel('profitPanel', leadId); } catch (e) {}
    }
    await loadEstimates(leadId);                                   // move the ★ badge
    try { await loadTimeline(leadId, window._leadDoc); } catch (e) {}  // show the audit entry
    if (typeof showToast === 'function') showToast('Primary estimate set — job value updated', 'success');
  } catch (e) {
    console.error('setPrimaryEstimate failed:', e);
    if (typeof showToast === 'function') showToast('Failed to set primary: ' + ((e && e.message) || 'unknown error'), 'error');
  }
}

// Archive (soft-delete) one of this lead's estimates. Both Archive buttons
// (the preview sheet and the legacy viewer modal) come through here, and the
// write itself is archiveEstimateAndSyncLead — the same call the dashboard's
// Delete makes — so archiving the PRIMARY estimate also promotes the next
// live one (or clears the pointer and its jobValue) instead of leaving the
// pipeline, KPIs and leaderboard on a ghost (review R5-8-2). Throws when the
// archive itself fails; the callers toast that.
async function _archiveCustomerEstimate(estimateId) {
  const leadId = window._customerId;
  const list = window._customerEstimates || [];
  const rowsApi = window.NBDCustomerEstimateRows || {};
  const { leadPatch } = await archiveEstimateAndSyncLead({
    estimateId,
    estimate: list.find(e => e && e.id === estimateId) || null,
    estimates: list,
    fs: { db, doc, getDoc, updateDoc, serverTimestamp },
    // Same reader + fallback as setPrimaryEstimate above.
    estValue: (e) => typeof rowsApi.estimateValue === 'function'
      ? rowsApi.estimateValue(e)
      : Number(e.grandTotal != null ? e.grandTotal : e.total != null ? e.total : e.amount) || 0,
    ask: window.nbdConfirm || ((m) => Promise.resolve(window.confirm(m))),
  });
  // No leads snapshot listener on this page: refresh the in-memory lead and
  // the header cell like setPrimaryEstimate does.
  if (leadPatch) {
    if (window._currentLead) Object.assign(window._currentLead, leadPatch);
    if (window._leadDoc) Object.assign(window._leadDoc, leadPatch);
    if ('jobValue' in leadPatch) {
      const jv = document.getElementById('infoJobValue');
      const v = Number(leadPatch.jobValue) || 0;
      if (jv) jv.textContent = v ? '$' + v.toLocaleString() : '—';
    }
  }
  window._currentEstimateId = null;
  await loadEstimates(leadId);
  const leadSnap = await getDoc(doc(db, 'leads', leadId));
  if (leadSnap.exists()) {
    await loadTimeline(leadId, leadSnap.data());
  }
}

async function loadEstimates(leadId) {
  try {
    const estDocs = await _getEstimateDocsForLead(leadId);

    if (!estDocs.length) {
      document.getElementById('estimateList').innerHTML = `
        <div class="empty">
          <div class="empty-icon"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" class="cbx-ico13"><rect x="4" y="3" width="12" height="14" rx="1.5"/><path d="M7 3V1.5h6V3"/><path d="M7 8h6M7 11h4"/></svg></div>
          No estimates yet
        </div>`;
      if (window.NBDEstimateLog) window.NBDEstimateLog.renderUnlogged([]);
      // Clear BOTH globals: loadEstimates is re-invoked (setPrimaryEstimate),
      // so returning early without resetting would leave the previous lead's
      // estimates driving this lead's chips and score. Mirrors
      // dashboard-bootstrap.module.js:3484.
      window._customerEstimates = [];
      window._estimates = [];
      return;
    }

    // Store estimates globally — filter soft-deleted records. Sort createdAt
    // DESC to match the dashboard shell (audit 2026-08-02: this array was
    // doc-id-ordered here but newest-first there, and doc-preflight takes
    // [0] — the same lead could generate a contract from a DIFFERENT
    // estimate depending on which page the rep opened it from).
    window._customerEstimates = estDocs
      .map(d => ({ id: d.id, ...d.data() }))
      .filter(e => !e.deleted)
      .sort((a, b) => {
        const ta = a.createdAt?.toDate?.()?.getTime() || 0;
        const tb = b.createdAt?.toDate?.()?.getTime() || 0;
        return tb - ta;
      });

    // ── window._estimates alias ──
    // customer-viewed-chip, customer-engagement-score, lead-score-panel (via
    // NBDLeadScore) and smart-followup all read window._estimates. Only
    // dashboard-bootstrap.module.js ever writes it, and customer.html does
    // not load that file — so on this page the array was undefined and all
    // four silently read []. That is not merely lost signal: smart-followup
    // falls through to its "link sent 5+ days ago, never opened" branch and
    // tells the rep something false, on precisely the leads whose homeowner
    // HAS opened the estimate. Same one-lead narrowing this bootstrap already
    // does for window._leads at :395.
    window._estimates = window._customerEstimates;
    // Load-bearing, not decoration. lead-score-panel attaches on
    // window._customerId, which is set at the top of loadCustomerData long
    // before estimates resolve, so without this it computes once against []
    // and never recomputes; customer-engagement-score has no poll at all.
    // Same event dashboard-bootstrap fires after its own loadEstimates.
    try {
      window.dispatchEvent(new CustomEvent('nbd:data-refreshed', { detail: { source: 'estimates' } }));
    } catch (_) { /* CustomEvent is universally available; never break the render for it */ }

    if (typeof window.nbdTitleCount === 'function') {
      window.nbdTitleCount('estimatesPanelTitle', 'Estimates', window._customerEstimates.length);
    }

    if (!window._customerEstimates.length) {
      document.getElementById('estimateList').innerHTML = `
        <div class="empty"><div class="empty-icon"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" class="cbx-ico13"><rect x="4" y="3" width="12" height="14" rx="1.5"/><path d="M7 3V1.5h6V3"/><path d="M7 8h6M7 11h4"/></svg></div>No estimates yet</div>`;
      if (window.NBDEstimateLog) window.NBDEstimateLog.renderUnlogged();
      return;
    }

    const esc = window.nbdEsc || (s => String(s == null ? '' : s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])));
    // Which of this lead's estimates is the primary (job-value driver)?
    // primaryEstimateId is stamped on the lead by #1036 on estimate create;
    // this list is the first UI that reads it. Fall back across the two lead
    // globals the customer page keeps in sync (_currentLead / _leadDoc).
    const primaryId = (window._currentLead || window._leadDoc || {}).primaryEstimateId || null;
    // Test entries (2026-12-14, J-021) are hidden, never deleted: the rule is
    // NBDCustomerEstimateRows.isJunkEstimate. "Show N hidden" lists them too.
    const _rowsApi = window.NBDCustomerEstimateRows;
    const _estParts = (_rowsApi && typeof _rowsApi.partitionEstimates === 'function')
      ? _rowsApi.partitionEstimates(window._customerEstimates, { primaryId })
      : { shown: window._customerEstimates, hidden: [] };
    const _showHiddenEsts = window._nbdShowHiddenEstimates === true;
    const _nHiddenEsts = _estParts.hidden.length;
    const _hiddenToggle = _nHiddenEsts
      ? `<button type="button" class="nbd-est-hidden-toggle cbx-mini" title="Hidden: ${esc(_rowsApi.JUNK_RULE_TEXT || '')}. Nothing is deleted.">${_showHiddenEsts ? 'Hide ' + _nHiddenEsts + ' test entr' + (_nHiddenEsts === 1 ? 'y' : 'ies') : 'Show ' + _nHiddenEsts + ' hidden'}</button>`
      : '';
    const html = (_showHiddenEsts ? window._customerEstimates : _estParts.shown).map(est => {
      // No chip when no tier applies (a Job Template estimate — 2026-09-25):
      // a 'better' chip on a gutter quote was a default, not a choice.
      const tier = (window.NBDCustomerEstimateRows?.tierApplies?.(est) === false)
        ? '' : String(est.tier || est.tierName || '');
      // Five tiers (2026-10-02): Economy muted, Beyond teal; Good keeps orange.
      const tierColor = tier==='beyond'?'#0e7490':tier==='best'?'var(--green)':tier==='better'?'#9B6DFF':tier==='economy'?'var(--m)':'var(--orange)';
      const tierLabel = tier ? `<span style="font-size:9px;font-weight:700;letter-spacing:.1em;text-transform:uppercase;color:${tierColor};border:1px solid ${tierColor};padding:1px 6px;border-radius:3px;margin-left:6px;">${esc(tier)}</span>` : '';
      // A logged estimate's own date (CRM-004) before the day it was logged.
      const _ed = (typeof est.estimateDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(est.estimateDate)) ? est.estimateDate.split('-').map(Number) : null;
      const dateStr = _ed ? new Date(_ed[0], _ed[1] - 1, _ed[2]).toLocaleDateString()
        : (est.createdAt?.toDate ? est.createdAt.toDate().toLocaleDateString() : '—');
      const isPrimary = primaryId && String(est.id) === String(primaryId);
      const primaryControl = isPrimary
        ? '<span class="nbd-est-primary-badge cbx-primary-badge">★ Primary</span>'
        : `<button class="nbd-est-primary cbx-mini cbx-mini-nw" data-est-id="${esc(est.id)}" title="Make this the lead&#39;s primary estimate">☆ Make primary</button>`;
      return `
        <div class="estimate-item nbd-est-row cbx-est-row" data-est-id="${esc(est.id)}">
          <div>
            <div class="estimate-title cbx-row">${esc(est.title || est.name || 'Estimate')}${tierLabel}</div>
            <div class="cbx-date">${esc(dateStr)}${est.type === 'quick_quote' ? ' · Quick Quote · ' + esc(est.status || 'Draft') : ''}</div>
            ${(() => {
              // The valid-through date prints once (J-006 SWP-018): the record
              // flags line under the date shows it, with "(expired)" when past,
              // so the meta line leaves it out.
              const m = window.NBDEstimateLog ? window.NBDEstimateLog.metaLine(Object.assign({}, est, { validThrough: '' })) : '';
              return m ? `<div class="est-meta">${esc(m)}</div>` : '';
            })()}
            ${(window.NBDEstimateLog && window.NBDEstimateLog.sentLine && window.NBDEstimateLog.sentLine(est)) ? `<div class="est-meta">${esc(window.NBDEstimateLog.sentLine(est))}</div>` : ''}
          </div>
          <div class="nbd-est-actions cbx-est-actions">
            <div class="estimate-amount cbx-amount">${est.grandTotal ? '$'+parseFloat(est.grandTotal).toLocaleString() : est.amount ? '$'+parseFloat(est.amount).toLocaleString() : 'Draft'}</div>
            ${primaryControl}
            <button class="nbd-est-export cbx-mini cbx-mini-nw" data-est-id="${esc(est.id)}" title="Export PDF" aria-label="Export PDF">📤 PDF</button>
            <button class="nbd-est-share cbx-mini cbx-mini-teal cbx-mini-nw" data-est-id="${esc(est.id)}" title="Copy customer view link" aria-label="Copy customer view link">🔗 Link</button>
            <button class="nbd-est-cert cbx-mini cbx-mini-orange cbx-mini-nw" data-est-id="${esc(est.id)}" title="Generate Warranty Certificate" aria-label="Generate Warranty Certificate">🛡️ Warranty</button>
          </div>
        </div>
      `;
    }).join('');

    const estListEl = document.getElementById('estimateList');
    estListEl.innerHTML = '<div class="cbx-est-hint">Job value follows the ★ primary estimate.</div>' + html + _hiddenToggle;
    estListEl.querySelectorAll('.nbd-est-hidden-toggle').forEach(btn => {
      btn.addEventListener('click', (ev) => { ev.stopPropagation(); window._nbdShowHiddenEstimates = !_showHiddenEsts; loadEstimates(leadId); });
    });
    if (window.NBDEstimateLog) window.NBDEstimateLog.renderUnlogged();
    estListEl.querySelectorAll('.nbd-est-row').forEach(row => {
      row.addEventListener('click', () => {
        // A Quick Quote (2026-12-14, J-021) reopens in its own sheet, where it
        // was built and where it is sent from.
        const est = window._customerEstimates.find(e => String(e.id) === String(row.dataset.estId));
        if (est && est.type === 'quick_quote' && typeof window.openQuickQuote === 'function') { window.openQuickQuote(est); return; }
        viewEstimate(row.dataset.estId);
      });
    });
    estListEl.querySelectorAll('.nbd-est-primary').forEach(btn => {
      btn.addEventListener('click', (ev) => { ev.stopPropagation(); setPrimaryEstimate(btn.dataset.estId); });
    });
    estListEl.querySelectorAll('.nbd-est-export').forEach(btn => {
      btn.addEventListener('click', (ev) => { ev.stopPropagation(); exportCustomerEstimate(btn.dataset.estId); });
    });
    estListEl.querySelectorAll('.nbd-est-share').forEach(btn => {
      btn.addEventListener('click', (ev) => { ev.stopPropagation(); shareEstimateViewLink(btn.dataset.estId); });
    });
    estListEl.querySelectorAll('.nbd-est-cert').forEach(btn => {
      btn.addEventListener('click', (ev) => { ev.stopPropagation(); generateCertFromEstimate(btn.dataset.estId); });
    });

    // Add hover effect via CSS
    document.querySelectorAll('.estimate-item').forEach(item => {
      item.addEventListener('mouseenter', () => {
        item.style.background = 'var(--s2)';
        item.style.borderLeft = '3px solid var(--orange)';
      });
      item.addEventListener('mouseleave', () => {
        item.style.background = '';
        item.style.borderLeft = '';
      });
    });
  } catch (e) {
    console.error('Error loading estimates:', e);
    // A failed read is not "No estimates yet" (CRM-004): say so, with a retry.
    const _el = document.getElementById('estimateList');
    if (_el) _el.innerHTML = '<div class="empty" data-est-error>Couldn’t load estimates. <button type="button" class="doc-btn" data-action="loadEstimates" data-arg="' + String(leadId || '').replace(/[&<>"']/g, '') + '">Try again</button></div>';
    // _estimateQueryScopes fires a SECOND company-scope query for
    // company_admin / manager / viewer; a rules denial on it throws the whole
    // function. Without this the alias above never runs and all four engines
    // revert to reading undefined — i.e. exactly the bug this commit fixes,
    // for the team-visibility case specifically. Never leave it undefined.
    window._estimates = window._customerEstimates || [];
  }
}

// ── W146: Share estimate view link ────────────────────────────────────────
// Mints a portal token (or reuses an active one in localStorage) and
// builds the customer-facing URL: /pro/estimate-view.html?token=…&estimateId=…
// The viewer page calls getEstimateForView (W146) which validates the
// token, stamps `viewedAt` + bumps `viewCount` on the estimate doc,
// and returns the redacted estimate for client-side render.
//
// The same token can be reused across multiple estimates that belong
// to the lead (the function checks lead-id match) so reps don't pile
// up tokens.
// Already in front of the customer: shared before, sent for signature, or a
// status past draft. Anything else is a Draft as far as the homeowner knows.
// Share-sheet title: NBD keeps "No Big Deal"; another company that has not
// named itself gets a plain title, never NBD's name (Lincoln, 2026-12-25).
function _estShareTitle() {
  let b = null;
  try { b = (window._brand && (window._msgBrand || window._brand)()) || null; } catch (_) { b = null; }
  const name = (b && b.displayName) || ((b && b.notPlatform) ? '' : 'No Big Deal');
  return name ? 'Your estimate from ' + name : 'Your estimate';
}
function _estimateAlreadyOut(est) {
  const e = est || {};
  if (e.sharedWithHomeowner === true || e.signatureSentAt || e.sentAt) return true;
  return /^(sent|viewed|signed|accepted|approved|won)$/i.test(String(e.status || ''));
}
window._estimateAlreadyOut = _estimateAlreadyOut;
window.shareEstimateViewLink = async function(estId) {
  const leadId = window._customerId;
  if (!leadId || !estId) {
    if (typeof showToast === 'function') showToast('Missing estimate or lead context.', 'error');
    return;
  }
  // A Draft goes out only on purpose (Grok QA 2026-12-20, P0): the link button
  // shared an unsent estimate with no question, and the homeowner's portal
  // then listed it as "Sent to you" while the CRM still read Draft. Sharing
  // is what puts an estimate in front of the customer, so a not-yet-shared,
  // not-yet-sent estimate asks first, and one with no price is refused.
  const _shEst = (window._customerEstimates || []).find((e) => e && String(e.id) === String(estId)) || null;
  if (_shEst && !_estimateAlreadyOut(_shEst)) {
    if (!(parseFloat(_shEst.grandTotal) > 0 || parseFloat(_shEst.amount) > 0)) {
      if (typeof showToast === 'function') showToast('This estimate has no price yet. Finish it before sharing it with the customer.', 'error');
      return;
    }
    const _ask = window.nbdConfirm || ((m) => Promise.resolve(window.confirm(m)));
    const _go = await _ask('This estimate has not been sent yet. The link shows it to the homeowner, and their portal will list it as sent to them. Share it now?');
    if (_go !== true) return;
  }
  // Check localStorage for a recently-minted token for this lead.
  // Tokens last 30 days by default; we also stash the expiry so we
  // skip stale ones without a round-trip to Firestore.
  //
  // Audit CA: partition the cache by uid. localStorage persists across
  // signin/signout (Firebase doesn't clear app-owned keys), so without
  // uid partitioning a token Rep A minted for Lead L would survive
  // sign-out and be readable by Rep B signing in to the same device.
  // Token grants homeowner-level access to the portal view — Rep B
  // shouldn't get any data for a lead they don't own. Falling back to
  // mint-fresh on cache miss is cheap (single callable round-trip).
  const _uid = (window._user && window._user.uid) || 'anon';
  const cacheKey = 'nbd_view_token_' + _uid + '_' + leadId;
  let token = null;
  try {
    // Also drop the legacy unpartitioned key if present, so the cache
    // doesn't keep a stale entry tied to a previous device user.
    // 2026-10-01 (security checklist): the cache lives in sessionStorage, not
    // localStorage. The token is a 30-day bearer credential for the homeowner
    // view; a persistent copy is readable by any script on the origin for a
    // month. Old localStorage copies (both key shapes) are dropped on read.
    const legacyKey = 'nbd_view_token_' + leadId;
    for (const k of [legacyKey, cacheKey]) {
      try { if (localStorage.getItem(k)) localStorage.removeItem(k); } catch (_) {}
    }
    const raw = sessionStorage.getItem(cacheKey);
    if (raw) {
      const cached = JSON.parse(raw);
      if (cached.token && cached.expiresAt && cached.expiresAt > Date.now() + 60_000) {
        token = cached.token;
      }
    }
  } catch (_) { /* fall through to mint */ }

  if (!token) {
    // Mint a new token via the existing createPortalToken callable
    // (already used by W118 portal flow + W144 supplements).
    try {
      if (!window._functions || !window._httpsCallable) {
        const mod = await import('/assets/vendor/firebase/10.12.2/firebase-functions.js');
        window._functions = mod.getFunctions();
        window._httpsCallable = mod.httpsCallable;
      }
      const fn = window._httpsCallable(window._functions, 'createPortalToken');
      const result = await fn({ leadId, ttlDays: 30 });
      token = result?.data?.token;
      const expiresAt = result?.data?.expiresAt;
      if (token && expiresAt) {
        try { sessionStorage.setItem(cacheKey, JSON.stringify({ token, expiresAt })); } catch (_) {}
      }
    } catch (e) {
      if (typeof showToast === 'function') showToast('Could not mint share link: ' + (e.message || 'try again'), 'error');
      return;
    }
  }
  if (!token) {
    if (typeof showToast === 'function') showToast('Could not mint share link.', 'error');
    return;
  }

  const url = window.location.origin + '/pro/estimate-view.html'
    + '?token=' + encodeURIComponent(token)
    + '&estimateId=' + encodeURIComponent(estId);

  // Persist the share decision on the estimate itself.
  //
  // Minting a token used to be the ONLY record that a rep had shared an
  // estimate, and it lived in localStorage — so nothing durable said "the
  // customer is allowed to see this one". getHomeownerPortalView now gates
  // its estimate card on this flag (functions/portal.js), which is what
  // stops an unshared scratch tier reaching the homeowner's portal.
  //
  // Since 2026-11-14 (review M2) the estimate-view link itself opens only a
  // shared estimate (getEstimateForView), so a failed stamp would hand the
  // rep a link the customer can't open: stop and say so instead.
  try {
    await updateDoc(doc(db, 'estimates', estId), {
      sharedWithHomeowner: true,
      sharedAt: serverTimestamp()
    });
  } catch (e) {
    console.warn('[estimate-share] could not stamp sharedWithHomeowner:', e && e.message);
    if (typeof showToast === 'function') showToast('Could not share the estimate — try again', 'error');
    return;
  }

  // Try the modern Web Share API first (mobile, opens native share
  // sheet straight to SMS/Messenger/email). Fall back to clipboard
  // copy for desktop. Final fallback: prompt() for legacy browsers.
  // iPadOS reports itself as a Mac: a Mac with touch points is an iPad (2026-11-25).
  if (navigator.share && (/Mobi|Android/i.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1))) {
    try {
      await navigator.share({
        title: _estShareTitle(),
        text: 'Here’s your estimate. Tap the link to review:',
        url,
      });
      return;
    } catch (e) {
      // iPhone Safari refuses a share sheet once the save above has outlived
      // the tap (2026-11-25 parity: Android usually got the sheet, iPhone the
      // copy box). One more tap on the confirm gives Safari a fresh gesture.
      const ask = window.nbdConfirm || ((m) => Promise.resolve(window.confirm(m)));
      if (e && e.name === 'NotAllowedError' && await ask('Your estimate link is ready. Share it now?')) {
        try { await navigator.share({ title: _estShareTitle(), text: 'Here’s your estimate. Tap the link to review:', url }); return; }
        catch (_) { /* cancelled: fall through to clipboard */ }
      }
      /* user cancelled; fall through to clipboard */
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    if (typeof showToast === 'function') showToast('Customer view link copied ✓', 'success');
  } catch (_) {
    // Last resort prompt — user can manually copy.
    try { window.nbdPrompt('Copy this link:', url); } catch (_) {}
  }
};

// NOTE: a second, dead window.generateCertFromEstimate definition used to live
// here (a sessionStorage '_pendingCert' → cert-wizard pre-fill flow). It was
// shadowed at runtime by the later async definition below (window assignments —
// last one wins), so it never executed. Removed as dead code. Its consumer
// (dashboard-bootstrap.module.js reads '_pendingCert' to pre-fill the wizard)
// is intentionally kept: that wizard-prefill was likely the *intended* UX and
// also routes through the sandboxed NBDDocViewer — restoring it (in place of
// the document.write popup below) is a UX call left to the owner.

// NOTE: a first, dead window.exportCustomerEstimate (a document.write print
// popup) used to live here. It was shadowed by the later jsPDF definition —
// window assignments, last one wins — so it never ran. Its two behaviours the
// winner lacked (buildDisplayRows retail lines, window._brand() tenant
// branding) were ported into that jsPDF export before this was deleted; see
// the "EXPORT ESTIMATE AS PDF" block below.

// Lightbox functionality.
//
// The ‹ › arrows used to walk window._customerPhotos regardless of which array
// actually opened the viewer. customer-tasks-ui.js's openPhotoLightbox() opens
// the SAME #lightbox from window._allPhotos and can't reach this module's
// _lightboxIndex, so paging out of one of its photos indexed a different array
// — and these two arrays differ in LENGTH, not just order (_customerPhotos
// drops the userId filter for team readers, see _photoQueryScopes; _allPhotos
// always filters by uid). So the cursor and the array it indexes must travel
// together: _lightboxSource is whatever array opened the viewer.
window._customerPhotos = [];
_lightboxIndex = 0;
_lightboxSource = null;

// srcArray is optional — callers on this page pass an index into
// window._customerPhotos and get the historical behaviour.
window.openLightbox = function(index, srcArray) {
  const src = Array.isArray(srcArray) ? srcArray : (window._customerPhotos || []);
  const photo = src[index];
  if (!photo) return;
  _lightboxSource = src;
  _lightboxIndex = index;
  document.getElementById('lightboxImg').src = photo.url;
  document.getElementById('lightbox').classList.add('active');
  document.body.style.overflow = 'hidden';
};

// Handshake for foreign openers (customer-tasks-ui.js's openPhotoLightbox,
// which is handed a bare url): tell the arrows which array they're paging and
// where in it the visible photo sits. Pass an empty array to disable paging.
// Registered in __NBD_CALL_REGISTRY at the end of this file (Globals
// Tranche 3 T3-C, 2026-09-18), no longer a bare window global.
function setLightboxSource(srcArray, idx) {
  _lightboxSource = Array.isArray(srcArray) ? srcArray : null;
  _lightboxIndex = Number(idx) || 0;
}

window.closeLightbox = function() {
  document.getElementById('lightbox').classList.remove('active');
  document.body.style.overflow = '';
};

// Empty/absent source: `idx % 0` is NaN and src[NaN].url throws, so page nowhere.
function _stepLightbox(delta) {
  const src = _lightboxSource || window._customerPhotos || [];
  if (!src.length) return;
  _lightboxIndex = (_lightboxIndex + delta + src.length) % src.length;
  const photo = src[_lightboxIndex];
  if (!photo || !photo.url) return;
  document.getElementById('lightboxImg').src = photo.url;
}

window.nextPhoto = function() { _stepLightbox(1); };

window.prevPhoto = function() { _stepLightbox(-1); };

// Keyboard navigation for lightbox
document.addEventListener('keydown', (e) => {
  if (!document.getElementById('lightbox').classList.contains('active')) return;
  if (e.key === 'Escape') closeLightbox();
  if (e.key === 'ArrowRight') nextPhoto();
  if (e.key === 'ArrowLeft') prevPhoto();
});

// Escape-key dismissal for the gallery share panel. Every .modal-bg modal on
// the page is now nbdModal-managed (batch-4 consolidation) and closes via the
// helper's own Esc handler, so this only needs to cover gallerySharePanel,
// which opens inline (display:block via flex container) and has no named
// close fn. The lightbox has its own handler above and returns early there.
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (document.getElementById('lightbox')?.classList.contains('active')) return;
  const share = document.getElementById('gallerySharePanel');
  if (share && share.style.display && share.style.display !== 'none') {
    share.style.display = 'none';
  }
});

// "Cancellation window ends <date>" (2026-10-04). Every contract signed in
// the app records lead.cancelBy — the last day of the homeowner's 3-business-
// day right to cancel (ky-insurance-law.js). Shown beside the stage badge
// while the window is open (through midnight of that day), hidden after.
function _renderCancelWindowChip(lead) {
  const el = document.getElementById('cancelWindowChip');
  if (!el) return;
  const J = window.NBDJurisdiction;
  const l = lead || window._currentLead || window._leadDoc || {};
  let open = false;
  try {
    open = !!(J && typeof J.cancelWindowOpen === 'function' && l.cancelBy &&
      J.cancelWindowOpen(l.cancelBy, new Date(), J.resolveTimeZone(window._legal ? window._legal() : window._companyProfile)));
  } catch (_) { open = false; }
  _renderCancelPacketFlag(l, J);
  if (!open) { el.hidden = true; el.textContent = ''; return; }
  const day = J.cancelByText(l.cancelBy);
  el.textContent = 'Cancellation window ends ' + day;
  el.title = 'The homeowner can cancel this contract without penalty until midnight on ' + day + '.';
  el.hidden = false;
}
// "Cancel forms need a new date" (2026-10-08, review R4 D9). A signing whose
// Notice of Cancellation could not be re-dated to the signing day stamps
// lead.cancelPacketStale (the server signing paths and document-generator.js).
// The recorded cancelBy is still counted from the signing — but the paper the
// homeowner holds is wrong until the rep gives them a new notice. Shown until
// a Right to Cancel document is generated for this customer (that clears it).
function _renderCancelPacketFlag(l, J) {
  const el = document.getElementById('cancelPacketFlag');
  if (!el) return;
  if (!l || l.cancelPacketStale !== true) { el.hidden = true; el.textContent = ''; el.title = ''; return; }
  let signed = '';
  let last = '';
  try { signed = (J && l.cancelPacketSignedOn) ? J.cancelByText(l.cancelPacketSignedOn) : ''; } catch (_) { signed = ''; }
  try { last = (J && l.cancelBy) ? J.cancelByText(l.cancelBy) : ''; } catch (_) { last = ''; }
  el.textContent = 'Cancel forms need a new date';
  el.title = 'The signed contract\u2019s Notice of Cancellation could not be re-dated to the signing day' +
    (signed ? ' (' + signed + ')' : '') + '. Generate a new Notice of Right to Cancel (Documents \u2192 Right to Cancel) and give it to the homeowner.' +
    (last ? ' The last day to cancel is ' + last + ', counted from the signing.' : '');
  el.hidden = false;
}
window.NBDCancelWindow = { render: (lead) => _renderCancelWindowChip(lead) };

// Stage progression — picks the right pipeline based on lead jobType.
//
// 2026-09-15 foundation rework. Three things changed from the original
// implementation (kept here as history because the reasons matter):
//  1. The hand-copied PIPELINES/STAGE_LABELS ladders are gone — see
//     _nextStageFor() above, now the one place this page computes "what's
//     next," shared with the button-label render on page load.
//  2. The write itself now goes through stage-write.js's commitStageChange()
//     — the SAME Firestore-transaction race guard moveCard() has always had
//     (STAGE_RACE_NOOP/STAGE_RACE_LOST), where this path previously used a
//     bare updateDoc with no protection against a kanban move landing on the
//     same lead at the same time.
//  3. The required-field gate is now a HARD BLOCK, matching the kanban
//     (Jo's call, 2026-09-15) — previously a non-blocking warning, because
//     this page's edit modal is still missing several of the gated fields
//     (insCarrier, claimNumber, estimateAmount, deductibleOrOwedByHO,
//     financeCompany, loanAmount, scheduledDate). Blocking without a way to
//     fill those in would strand the rep. Since 2026-10-03 the block opens
//     an inline bottom sheet (stage-gate-sheet.js) for exactly the missing
//     fields; until then its toast left the page for the dashboard editor.
//  4. No more window.location.reload() — the stage change updates local
//     state + the visible button/label in place, the way every other save
//     on this page already works.
// Call to Close P1 (2026-11-09): the call brief's stage card passes its own
// target (opts: lostReason; asked = it already confirmed; onUndone = its
// toast's Undo committed). The button passes none.
window.progressStage = async function(target, opts) {
  // 2026-09-25: a viewer is read-only (Jo's decision B; role-gate.js).
  if (window.NBDRole && !window.NBDRole.guard()) return;
  const lead = window._currentLead || window._leadDoc || {};
  const current = window._currentStage || lead.stage || 'new';
  const o = (typeof target === 'string' && opts) || {};
  const next = typeof target === 'string'
    ? (target && target !== current ? { nextStage: target, label: (window.stageLabel && window.stageLabel(target)) || target } : null)
    : _nextStageFor({ ...lead, stage: current });
  if (!next) return;
  const { nextStage, label } = next;

  // Closed job moved back (Jo's live test, 2026-12-12): a NEW job at that
  // stage, or reopen this one? Same two asks as the board (crm-pipeline.js
  // _askNewJobOrReopen). Cancelling both cancels the move.
  const _J = window.NBDJobs;
  if (_J && typeof _J.isReopenMove === 'function' && _J.isReopenMove(current, nextStage, window.stageRole)) {
    const _ask = window.nbdConfirm || ((m) => Promise.resolve(window.confirm(m)));
    if (await _ask(`This job is Closed. Start a NEW job for this customer at "${label}"?\n\nThe closed job stays as it is, with its own card.`)) {
      try {
        await _J.startNewJobAt({ ...lead, id: window._customerId || lead.id }, nextStage, {
          stageRole: typeof window.stageRole === 'function' ? window.stageRole(nextStage) : undefined,
          jobType: lead.jobType,
        });
        if (window.showToast) window.showToast('New job started. The closed job is kept.', 'success');
      } catch (_newJobErr) {
        if (window.showToast) window.showToast('Could not start the new job. Try again.', 'error');
      }
      return;
    }
    if (!(await _ask(`Reopen the closed job and move it back to "${label}" instead?`))) return;
  }

  // 3-day cancellation window (2026-10-04): a move that starts the work
  // (materials ordered, crew scheduled, …) before lead.cancelBy says so in
  // the confirm. Warn, never block — "Move" still moves.
  //
  // 2026-10-08 (phone audit 2026-10-07 #10): a NORMAL move no longer asks
  // "Move customer to X?" — one tap moves it and the toast offers Undo for
  // a few seconds (the kanban never asked either). The confirm stays only
  // where it earns its tap: the cancellation-window warning, or a
  // destructive destination (Lost / Archived / Cancelled) —
  // stage-write.js stageMoveNeedsConfirm.
  let cxlWarn = '';
  try {
    const J = window.NBDJurisdiction;
    if (J && typeof J.workStartWarning === 'function') {
      cxlWarn = J.workStartWarning(window._currentLead || lead, nextStage, new Date(),
        J.resolveTimeZone(window._legal ? window._legal() : window._companyProfile));
    }
  } catch (_) { cxlWarn = ''; }
  // Use nbdConfirm when available — native confirm() is patched by
  // standalone-compat.js to silently return true in PWA mode, which
  // means the user never actually sees the prompt. nbdConfirm renders
  // a real themed modal in both modes.
  // The call brief's sheet already asked (o.asked): no second ask, unless a
  // cancellation-window warning applies.
  const ask = (m) => (o.asked && !cxlWarn ? Promise.resolve(true) : (window.nbdConfirm || ((x) => Promise.resolve(window.confirm(x))))(m));
  const _destRole = (typeof window.stageRole === 'function') ? window.stageRole(nextStage) : null;
  const mustAsk = _stageMoveNeedsConfirm(nextStage, { warning: cxlWarn, role: _destRole });
  if (mustAsk) {
    const ok = await ask(cxlWarn
      ? `⚠ ${cxlWarn}\n\nMove customer to "${label}" stage anyway?`
      : `Move customer to "${label}" stage?`);
    if (!ok) return;
  }
  // Undo is offered only for a plain move: one that asked first, or one
  // that ran the warranty-claim intake / resolution (those write a claim),
  // is not silently reversible from a toast.
  let undoable = !mustAsk;

  // Pre-flight: surface common failure causes immediately rather than
  // letting the writer fail silently. The original implementation
  // swallowed errors via patched alert() (also a 4s toast in PWA),
  // which is why "the button does nothing" felt accurate.
  if (!window._customerId) {
    if (window.showToast) window.showToast('Could not find this customer record (try reloading).', 'error');
    return;
  }
  if (!window.db || !window.doc) {
    if (window.showToast) window.showToast('Firebase not ready yet — wait a moment and retry.', 'error');
    return;
  }

  // Required-field gate — HARD BLOCK, same rule the kanban enforces
  // (missingRequiredFields from crm-stages.js), with an escape hatch this
  // page can actually offer: jump to the full editor rather than stranding
  // the rep with a field the modal here doesn't have.
  //
  // 2026-10-03 (stage-flow lane): the escape hatch used to be a toast whose
  // "Open full editor" LEFT this page for the dashboard editor. Now an inline
  // bottom sheet (stage-gate-sheet.js) asks for just the missing fields —
  // pre-filling what the CRM already knows — saves them on the lead, and the
  // move carries on below. Cancel = no move, same as before.
  if (typeof _missingRequiredFields === 'function') {
    const missing = _missingRequiredFields({ ...(window._currentLead || {}), stage: nextStage }) || [];
    if (missing.length) {
      const sheet = window.NBDStageGateSheet;
      if (!sheet || typeof sheet.open !== 'function') {
        if (window.showToast) window.showToast(`Can't move to "${label}" yet — missing: ${missing.map(_requiredFieldLabel).join(', ')}.`, 'error');
        return;
      }
      const stored = window._currentLead || lead;
      const saved = await sheet.open({
        lead: stored, stage: nextStage, stageLabel: label, missing,
        estimates: window._customerEstimates || [],
        labelFor: _requiredFieldLabel,
        missingFn: _missingRequiredFields,
        save: async (patch) => {
          await updateDoc(doc(db, 'leads', window._customerId), { ...patch, updatedAt: serverTimestamp() });
          [window._currentLead, window._leadDoc, lead].forEach((o) => { if (o) Object.assign(o, patch); });
        },
      });
      // NBD-0308 (2026-12-15): a closed sheet used to leave the stage where it
      // was without a word, so the move looked saved until a refresh.
      if (!saved) {
        if (window.showToast) window.showToast(`Stage not changed. "${label}" needs ${missing.map(_requiredFieldLabel).join(' and ')} first.`, 'warning');
        return;
      }
    }
  }

  // ─── Warranty-claim guard ───
  // Runs AFTER the required-field gate above (CRM sweep R14, 2026-09-28):
  // this guard WRITES (files or resolves a claim), and resolving a claim then
  // being refused by the gate left the lead in Warranty Claim with no open
  // claim behind it. Check first, write after — same order as moveCard.
  // 2026-09-15 (Warranty Claim lane). Same two-directional guard as
  // crm-pipeline.js's moveCard() — this page's OWN write path
  // (progressStage) shares the same commitStageChange() call below, so it
  // needs the identical gate or a customer-page move could open/leave a
  // claim un-tracked. See moveCard()'s own comment for the full rationale;
  // canceling either prompt cancels the whole move.
  if (nextStage === 'warranty_claim' && current !== 'warranty_claim') {
    if (!(window.WarrantyClaim && typeof window.WarrantyClaim.promptIntake === 'function')) {
      if (window.showToast) window.showToast('Warranty claim tool not loaded — reload and try again', 'warning');
      return;
    }
    let opened;
    try { opened = await window.WarrantyClaim.promptIntake(lead); }
    catch (e) { if (window.showToast) window.showToast('Could not open the claim: ' + e.message, 'error'); return; }
    if (!opened) return;
    undoable = false;
  } else if (current === 'warranty_claim' && nextStage !== 'warranty_claim' && lead.openWarrantyClaimId) {
    if (!(window.WarrantyClaim && typeof window.WarrantyClaim.promptResolution === 'function')) {
      if (window.showToast) window.showToast('Warranty claim tool not loaded — reload and try again', 'warning');
      return;
    }
    let resolved;
    try { resolved = await window.WarrantyClaim.promptResolution(lead); }
    catch (e) { if (window.showToast) window.showToast('Could not resolve the claim: ' + e.message, 'error'); return; }
    if (!resolved) return;
    undoable = false;
  }

  const btnEl = document.getElementById('stageProgressBtn');
  const btnText = btnEl ? btnEl.innerHTML : '';
  if (btnEl) { btnEl.disabled = true; btnEl.innerHTML = '… Saving'; }

  const oldStage = current;
  try {
    await _commitStageChange(window._customerId, nextStage, oldStage, {
      actorLabel: window.auth?.currentUser?.email,
      jobType: lead.jobType || null,
      ...((_destRole === 'lost' || nextStage === 'lost') && o.lostReason ? { isLostMove: true, lostReason: o.lostReason } : {}),
    });

    // In-place update — no reload (see _applyStageOnPage).
    _applyStageOnPage(lead, nextStage, label);

    // Closed with reminders still open → ask to close them or keep them
    // (CRM-006). After the stage toast, never before the write.
    if (window.NBDJobClosePrompts && window.NBDJobClosePrompts.isClosedStage(nextStage)) {
      setTimeout(() => { window.NBDJobClosePrompts.afterClose(window._customerId).catch(() => {}); }, 0);
    }

    if (window.showToast) {
      if (undoable) {
        // Undo = the same guarded write back (STAGE_RACE_* if another tab
        // moved it meanwhile — then refresh rather than clobber).
        window.showToast({
          message: '✓ Stage moved to ' + label, type: 'success', duration: 6000, undoText: 'Undo',
          undoAction: () => _undoStageMove(lead, oldStage, nextStage, o.onUndone),
        });
      } else {
        window.showToast('✓ Stage moved to ' + label, 'success');
      }
    }
    return true;
  } catch (e) {
    // STAGE_RACE_NOOP / STAGE_RACE_LOST: another tab (kanban or this same
    // page open elsewhere) already moved this lead since our `oldStage`
    // snapshot. Unlike every other failure here, this isn't a write error —
    // our local view is just stale. The kanban resyncs via loadLeads();
    // this page has no equivalent single-lead refetch, so reload once,
    // deliberately, to pick up the real stored stage rather than show a
    // false "failed to move" toast.
    if (e && (e.message === 'STAGE_RACE_NOOP' || e.message === 'STAGE_RACE_LOST')) {
      if (window.showToast) window.showToast('Another tab moved this lead — refreshing.', 'info');
      setTimeout(() => window.location.reload(), 800);
      return;
    }
    console.error('Error updating stage:', e);
    if (btnEl) { btnEl.disabled = false; btnEl.innerHTML = btnText; }
    const msg = (e && e.message) ? e.message : 'unknown error';
    _cbNotify('Failed to move stage: ' + msg, 'error');
  }
};

// Mirror a stage change on this page without a reload: the local state
// moveCard() keeps on the kanban side (so a second click, or any other code
// on this page that reads these, sees the new stage), the header stage pill
// (it kept showing the OLD stage until a reload while the button beside it
// had already advanced), the button's own "next stage" label (recomputed
// from the NEW current stage), and the panels that key off the stage, each
// already guarded elsewhere on this page for a defer-order race. Shared by
// progressStage and its Undo (2026-10-08).
function _applyStageOnPage(lead, stage, label) {
  window._currentStage = stage;
  lead.stage = stage;
  if (window._currentLead) window._currentLead.stage = stage;
  if (window._leadDoc) window._leadDoc.stage = stage;
  try {
    const stageBadge = document.getElementById('customerStage');
    if (stageBadge) {
      // NBD-0308 (2026-12-15): keep csi-stage-btn (customer-stage-invoice.js
      // wireBadge), which a plain className write dropped, so the badge lost
      // its button look after a move.
      const wasBtn = stageBadge.classList.contains('csi-stage-btn');
      stageBadge.textContent = label;
      stageBadge.className = 'stage-badge stage-' + String(stage).toLowerCase().replace(/[_\s]+/g, '-') + (wasBtn ? ' csi-stage-btn' : '');
    }
  } catch (_) {}
  // NBD-0308: the Edit Info stage picker kept the OLD stage, so the next save
  // tried to move it back; and days in stage kept counting the old stage.
  try {
    const sel = document.getElementById('editStage');
    if (sel) { sel.value = stage; sel.dataset.was = stage; }
  } catch (_) {}
  try {
    const dis = document.getElementById('daysInStageBadge');
    if (dis) {
      const terminal = stage === 'closed' || stage === 'lost';
      lead.stageStartedAt = new Date();
      dis.textContent = 'Today';
      dis.style.color = 'var(--m)'; dis.style.background = 'var(--s)'; dis.style.borderColor = 'var(--br)';
      dis.style.display = terminal ? 'none' : '';
    }
  } catch (_) {}
  const btnEl = document.getElementById('stageProgressBtn');
  const after = _nextStageFor(lead);
  if (btnEl) {
    if (after) {
      btnEl.textContent = `→ Move to ${after.label}`;
      btnEl.disabled = false;
      btnEl.style.display = '';
    } else {
      // No further stage in this track (e.g. just hit 'closed') — hide
      // rather than show a disabled button with nothing left to do.
      btnEl.style.display = 'none';
    }
  }
  try { if (window.JobChecklist?.render) window.JobChecklist.render(lead); } catch (_) {}
  try { if (window.ClaimPanel?.render) window.ClaimPanel.render('insurancePanel', lead); } catch (_) {}
  try { if (window.WarrantyClaim?.renderPanel) window.WarrantyClaim.renderPanel('warrantyClaimPanel', lead); } catch (_) {}
  // NBD-0308: the move wrote a "Stage moved to …" note and history entry;
  // show them now instead of after a page refresh.
  try { const _id = window._customerId; if (_id) { if (typeof window.loadNotes === 'function') window.loadNotes(_id); loadTimeline(_id, window._leadDoc || lead); } } catch (_) {}
}

// Undo a one-tap stage move (2026-10-08): the same transaction-guarded write
// back to the stage it came from. Not a delete — the history keeps both
// entries, the honest record of what happened.
// onUndone: the caller's hook once the move back committed (the call brief
// logs its stage accept as undone).
async function _undoStageMove(lead, fromStage, movedTo, onUndone) {
  if (!window._customerId || !fromStage) return;
  if ((window._currentStage || lead.stage) !== movedTo) return;   // moved again since
  try {
    await _commitStageChange(window._customerId, fromStage, movedTo, {
      actorLabel: window.auth?.currentUser?.email,
      jobType: lead.jobType || null,
    });
    const back = (typeof window.stageLabel === 'function' && window.stageLabel(fromStage)) || fromStage;
    _applyStageOnPage(lead, fromStage, back);
    if (window.showToast) window.showToast('Moved back to ' + back, 'info');
    if (typeof onUndone === 'function') { try { onUndone(); } catch (_) { /* the move back is saved */ } }
  } catch (e) {
    if (e && (e.message === 'STAGE_RACE_NOOP' || e.message === 'STAGE_RACE_LOST')) {
      if (window.showToast) window.showToast('Another tab moved this lead — refreshing.', 'info');
      setTimeout(() => window.location.reload(), 800);
      return;
    }
    if (window.showToast) window.showToast('Could not undo the move: ' + ((e && e.message) || 'unknown error'), 'error');
  }
}

// Task toggle
// window.toggleTask lives in customer-tasks-ui.js (leads/{leadId}/tasks). A
// second copy here wrote the RETIRED top-level /tasks store and only lost
// because that file loads later; removed so script order can never revive it
// (CRM audit 2026-11-06, DT-F10).

// Error display
function showError(title, message) {
  const container = document.querySelector('.container');
  const esc = window.nbdEsc || (s => String(s == null ? '' : s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])));
  container.innerHTML = `
    <div class="cbx-err">
      <div class="cbx-err-icon">⚠️</div>
      <div class="cbx-err-title">${esc(title)}</div>
      <div class="cbx-err-msg">${esc(message)}</div>
      <a href="/pro/dashboard" class="btn btn-orange">← Back to Dashboard</a>
    </div>
  `;
}

// ============================================
// PHOTO UPLOAD SYSTEM
// ============================================

window._uploadQueue = [];

// True from an Upload tap until that batch's last photo has settled
// (2026-09-25). Until then "is anything uploading?" was inferred from each
// item's progress — and an item reads 100% as soon as its BYTES land, while
// its download URL and photo doc are still being written. In that window
// the indicator hid, and closing the modal cleared the queue under the
// running loop. One flag, set and cleared by uploadPhotos() alone, answers
// the question for the modal, its close hook and the indicator.
let _uploadBatchRunning = false;

// A queue item is in flight from the moment the loop takes it until it
// settles, successfully (done) or not (failed).
function _isUploadInflight(it) {
  return !!it && !!it.uploading && !it.done && !it.failed;
}
function _uploadInProgress() {
  return _uploadBatchRunning || (window._uploadQueue || []).some(_isUploadInflight);
}

// Empty the queue, the preview and the file input's selection, so the next
// open starts fresh. Never while a batch runs — see openUploadModal.
// keepFailed leaves the photos that failed to upload, marked, and nothing
// else (see uploadPhotos' failure branch).
function _resetUploadQueue(keepFailed) {
  const prev = window._uploadQueue || [];
  window._uploadQueue = keepFailed
    ? prev.filter(function(it){ return it && it.failed; })
    : [];
  prev.forEach(function(it){ if (window._uploadQueue.indexOf(it) < 0) _releaseUploadPreview(it); });
  const preview = document.getElementById('uploadPreview');
  if (preview) preview.innerHTML = '';
  const fileInput = document.getElementById('fileInput');
  if (fileInput) fileInput.value = '';
  updateUploadPreview();
}

// Background-safe close cleanup — runs on EVERY dismiss path (Cancel/×
// button, Esc, backdrop) via nbdModal's onClose. If a batch is running,
// keep the queue + uploads going and just refresh the global widget
// (uploadPhotos() clears the queue itself when the batch ends); otherwise
// clear the queue + preview + file input so the next open starts fresh.
function _uploadModalOnClose() {
  var hasInflight = _uploadInProgress();
  if (hasInflight) {
    updateGlobalUploadStatus();
    return;
  }
  _resetUploadQueue();
  updateGlobalUploadStatus();
}

window.openUploadModal = function() {
  // "View details" on the in-flight upload indicator is THIS function
  // (data-action="openUploadModal"), and so is every Upload button on the
  // page (2026-09-25). The fresh-start reset below used to run
  // unconditionally, so opening the modal mid-upload set
  // window._uploadQueue = [] under the running uploadPhotos() loop: it
  // stopped after the photo already in flight, the rest of the batch was
  // never sent, the toast still said "✓ Uploaded 3 photos" and the modal
  // the rep had just opened snapped shut. While a batch runs, open onto the
  // live queue instead — every tile, its progress, the busy Upload button.
  if (_uploadInProgress()) {
    renderUploadPreviewStructure();
    window.nbdModal.open('uploadModal', { onClose: _uploadModalOnClose });
    updateGlobalUploadStatus(); // hides "View details" behind the open modal
    return;
  }
  // Belt-and-suspenders reset — Joe reported the prior batch's photos
  // still showing when reopening the modal. Likely cause: iOS Safari
  // BFCache or PWA state preservation can leave the queue + preview
  // DOM intact across navigations, and reopening the modal didn't fully
  // clear them. Force-reset all three sources of stale state:
  //   1) the JS queue array
  //   2) the preview container's innerHTML
  //   3) the file input's selection (so the same files can be picked again)
  // Except photos that FAILED (2026-09-25, #1773 review): those stay, marked
  // "Failed" and never re-sent, until the rep dismisses them (Cancel) or
  // starts the next batch. A rep who had the modal shut when the batch ended
  // otherwise had a 9-second toast as the only record of which shots to
  // pick again. Unlike the stale tiles Joe reported, these cannot be sent
  // twice: nothing sends a failed tile.
  _resetUploadQueue(true);
  // A fresh open starts the phase picker on the photo tab the rep is looking
  // at, else During (J-021, 2026-12-14). Mid-batch opens (above) keep it.
  window.setUploadPhase(_defaultUploadPhase());
  window.nbdModal.open('uploadModal', { onClose: _uploadModalOnClose });
};

// The phase every photo in the next batch is filed under (J-021, 2026-12-14).
// Every upload used to arrive with no phase, which the grid shows under
// During, and the modal had no way to say otherwise. The rep picks Before /
// During / After here; a photo can still be moved after, in the Edit Photo
// popup (tap it) or with Select -> Set phase.
// Sort later (Joe, 2026-12-14) files the batch with no phase at all, so
// Review & Sort lists those photos as unsorted (its filter keys on a missing
// phase); window._uploadPhase is '' for it and the photo doc writes null.
const UPLOAD_PHASES = ['Before', 'During', 'After'];
const UPLOAD_SORT_LATER = 'Sort later';
function _defaultUploadPhase() {
  return UPLOAD_PHASES.indexOf(window._photoFilter) >= 0 ? window._photoFilter : 'During';
}
window.setUploadPhase = function(phase) {
  if (UPLOAD_PHASES.indexOf(phase) < 0 && phase !== UPLOAD_SORT_LATER) return;
  window._uploadPhase = phase === UPLOAD_SORT_LATER ? '' : phase;
  const picker = document.getElementById('uploadPhasePicker');
  if (!picker) return;
  let btns = picker.querySelectorAll('button[data-arg]');
  if (!btns.length) {
    // The buttons are made here, not in customer.html, to keep that page
    // inside its size budget (dashboard-boot-budget). The page's own
    // data-action delegate handles their clicks.
    UPLOAD_PHASES.concat(UPLOAD_SORT_LATER).forEach(function(p) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'upload-phase-btn';
      b.setAttribute('data-action', 'setUploadPhase');
      b.setAttribute('data-arg', p);
      b.textContent = p;
      picker.appendChild(b);
    });
    btns = picker.querySelectorAll('button[data-arg]');
  }
  btns.forEach(function(b) {
    const on = b.getAttribute('data-arg') === phase;
    b.classList.toggle('is-active', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
};

window.closeUploadModal = function() {
  // Routes through nbdModal → _uploadModalOnClose, which preserves in-flight
  // uploads (the modal hides but the queue + widget keep running).
  window.nbdModal.close('uploadModal');
};

// Drag and drop handlers - Initialize after DOM loads
function initPhotoUploadHandlers() {
  const uploadZone = document.getElementById('uploadZone');
  if (!uploadZone) return;
  // Bind once (2026-09-25). This runs on every open of the modal — and
  // "View details" on the upload indicator is an open — so each open added
  // another drop listener, and one dragged photo was queued, previewed and
  // uploaded once per open since the page loaded.
  if (uploadZone.dataset.dropBound === '1') return;
  uploadZone.dataset.dropBound = '1';

  uploadZone.addEventListener('dragover', (e) => {
    e.preventDefault();
    uploadZone.classList.add('drag-over');
  });

  uploadZone.addEventListener('dragleave', () => {
    uploadZone.classList.remove('drag-over');
  });

  uploadZone.addEventListener('drop', (e) => {
    e.preventDefault();
    uploadZone.classList.remove('drag-over');

    const files = Array.from(e.dataTransfer.files).filter(isSupportedImageFile);
    addFilesToQueue(files);
  });
}

// ── HEIC-aware image detector ──
// Chrome on Windows / some Firefox versions return an EMPTY MIME type
// for HEIC files from iPhone. Falling back to filename extension fixes
// the false-negative. Also accepts jpeg/png/webp/gif/heic/heif/avif.
const SUPPORTED_IMAGE_EXT = /\.(jpe?g|png|webp|gif|heic|heif|avif|bmp|tiff?)$/i;
const SUPPORTED_IMAGE_MIME = /^image\/(jpe?g|png|webp|gif|heic|heif|avif|bmp|tiff?)$/i;
function isSupportedImageFile(file) {
  if (!file) return false;
  // Prefer MIME type when the browser fills it in
  if (file.type && SUPPORTED_IMAGE_MIME.test(file.type)) return true;
  // Generic 'image/*' match (browser told us it's an image)
  if (file.type && file.type.startsWith('image/')) return true;
  // Fallback: check filename extension (handles empty-MIME HEIC case)
  if (file.name && SUPPORTED_IMAGE_EXT.test(file.name)) return true;
  return false;
}
// Expose globally so other handlers can reuse it
window.isSupportedImageFile = isSupportedImageFile;

// Call initialization when modal is opened
const originalOpenUploadModal = window.openUploadModal;
window.openUploadModal = function() {
  // 2026-09-25: a viewer is read-only (Jo's decision B; role-gate.js).
  if (window.NBDRole && !window.NBDRole.guard()) return;
  originalOpenUploadModal();
  initPhotoUploadHandlers();
};

window.handleFileSelect = function(event) {
  const files = Array.from(event.target.files);
  addFilesToQueue(files);
  event.target.value = ''; // Reset input
};

// No batch cap (J-021, 2026-12-14). Picking more than 25 photos used to keep
// the first 25 and drop the rest behind one toast that was easy to miss. The
// cap was there because every staged photo was read whole into a data: URL
// for its thumbnail — 200 iPhone shots is over a gigabyte of base64 — and an
// iPhone "Select All" hung the tab. A thumbnail is now an object URL (no copy
// of the bytes), released when the photo leaves the queue, and the upload
// sends a few at a time (PHOTO_UPLOAD_CONCURRENCY), so every photo picked is
// queued and sent. The 15 MB per-file limit below stays.
function _releaseUploadPreview(item) {
  if (item && typeof item.preview === 'string' && item.preview.indexOf('blob:') === 0
      && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
    try { URL.revokeObjectURL(item.preview); } catch (e) { /* already gone */ }
  }
}

function addFilesToQueue(files) {
  let added = 0;
  files.forEach(file => {
    // Validate file size (max 15MB — iPhone HEIC photos often exceed 10MB)
    if (file.size > 15 * 1024 * 1024) {
      _cbNotify(`${file.name} is too large (${(file.size/1024/1024).toFixed(1)} MB). Max is 15 MB.`, 'warning');
      return;
    }

    // Validate file type — HEIC-aware (checks MIME + filename extension)
    if (!isSupportedImageFile(file)) {
      _cbNotify(`${file.name} is not a supported image type. Use JPG, PNG, HEIC, HEIF, WebP, GIF or AVIF.`, 'warning');
      return;
    }

    // Create preview — an object URL where the engine has one (all current
    // browsers); an old engine reads the file as before.
    const item = { file: file, preview: '', progress: 0, uploading: false };
    if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
      item.preview = URL.createObjectURL(file);
      window._uploadQueue.push(item);
      added++;
      return;
    }
    const reader = new FileReader();
    reader.onload = (e) => {
      item.preview = e.target.result;
      window._uploadQueue.push(item);
      updateUploadPreview();
      _showStagedPhotos();
    };
    reader.readAsDataURL(file);
  });
  // One redraw for the whole pick, not one per photo.
  if (added) {
    updateUploadPreview();
    _showStagedPhotos();
  }
}

// A photo that lands while the modal is shut must not wait behind it
// (2026-09-25, #1773 review). The picker stays open over the modal for as
// long as the rep browses the camera roll — seconds, on an iPhone. If the
// running batch's last photo settles meanwhile, uploadPhotos() clears the
// batch and closes the modal, and the picked files then arrive in a fresh
// queue behind a closed modal: no tiles, no Upload button, no indicator,
// and the next open's fresh-start reset threw them away unsent. A photo that
// lands MID-batch joins it (the loop re-reads the queue's length); one that
// lands after reopens the modal onto itself, staged, for an Upload tap.
// nbdModal.open directly, not openUploadModal: that one starts fresh.
function _showStagedPhotos() {
  if (_uploadBatchRunning || !window.nbdModal) return;
  const modal = document.getElementById('uploadModal');
  if (!modal || modal.classList.contains('open')) return;
  window.nbdModal.open('uploadModal', { onClose: _uploadModalOnClose });
}

// updateUploadPreview() runs on every state_changed tick (potentially
// multiple times per second per file). The original blew away the
// container's innerHTML on every call — re-decoding 25 thumbnails and
// re-creating 25 progress bars per tick. This split keeps the structure
// stable and only patches the bar/percent text via direct refs.
function renderUploadPreviewStructure() {
  const container = document.getElementById('uploadPreview');
  const uploadBtn = document.getElementById('uploadBtn');
  const uploadCount = document.getElementById('uploadCount');
  if (!container || !uploadBtn || !uploadCount) return;

  if (window._uploadQueue.length === 0) {
    container.innerHTML = '';
    uploadBtn.style.display = 'none';
    return;
  }

  var html = '';
  for (var i = 0; i < window._uploadQueue.length; i++) {
    var item = window._uploadQueue[i];
    html += '<div class="preview-item' + (item.failed ? ' failed' : '') + '" data-upload-idx="' + i + '">';
    html += '<img src="' + item.preview + '" alt="Preview" loading="lazy" decoding="async">';
    if (!item.uploading) {
      // data-arg was written as  data-arg=" + i + "  — the concatenation sat
      // INSIDE the string literal, so every button shipped the literal text
      // " + i + " as its argument. The delegate handed that to
      // removeFromQueue, splice() coerced it to 0, and tapping x on ANY
      // staged photo removed the FIRST one. The correct
      // data-upload-idx="' + i + '" was on the same line, which is what made
      // it invisible for so long.
      html += '<button class="preview-remove" data-action="removeFromQueue" data-arg="' + i + '">×</button>';
    }
    html += '<div class="preview-progress" style="display:' + (item.uploading ? 'block' : 'none') + ';">';
    html += '<div class="preview-progress-bar" style="width:' + _uploadTileBar(item) + '%"></div>';
    html += '</div>';
    html += '<div class="preview-progress-pct" style="display:' + (item.uploading ? 'block' : 'none') + ';">' + _uploadTileLabel(item) + '</div>';
    html += '</div>';
  }
  container.innerHTML = html;
  // The button sends what has not been tried (2026-09-25): a failed photo
  // kept on screen after its batch (see uploadPhotos) is a record, not part
  // of the next send, so it is neither counted nor, alone, a reason to show
  // the button. While a batch runs the button stays up, busy.
  var sendable = window._uploadQueue.filter(function(it){ return it && !it.failed; }).length;
  uploadBtn.style.display = (sendable || _uploadBatchRunning) ? 'block' : 'none';
  uploadCount.textContent = sendable;
  const noun = document.getElementById('uploadCountNoun'); // "Upload 1 Photos"
  if (noun) noun.textContent = sendable === 1 ? 'Photo' : 'Photos';
}

// A tile's bar and label. A photo that failed says so (2026-09-25, #1773
// review): it used to keep its last progress — "0%" for a refused start —
// so the reopened modal could not tell the rep which photo had not saved.
function _uploadTileBar(item) {
  return item.failed ? 100 : (item.progress || 0);
}
function _uploadTileLabel(item) {
  return item.failed ? 'Failed' : Math.round(item.progress || 0) + '%';
}

// Surgical per-tick update — only touches the bar width + percent text
// for the one item that just ticked. Falls back to full structure
// render when the count of items doesn't match (add/remove from queue).
function updateUploadPreviewItem(idx) {
  const container = document.getElementById('uploadPreview');
  if (!container) return;
  var tile = container.querySelector('.preview-item[data-upload-idx="' + idx + '"]');
  if (!tile) {
    renderUploadPreviewStructure();
    return;
  }
  var item = window._uploadQueue[idx];
  if (!item) {
    renderUploadPreviewStructure();
    return;
  }
  var bar = tile.querySelector('.preview-progress-bar');
  var barWrap = tile.querySelector('.preview-progress');
  var pct = tile.querySelector('.preview-progress-pct');
  tile.classList.toggle('failed', !!item.failed);
  if (bar) bar.style.width = _uploadTileBar(item) + '%';
  if (barWrap) barWrap.style.display = item.uploading ? 'block' : 'none';
  if (pct) {
    pct.textContent = _uploadTileLabel(item);
    pct.style.display = item.uploading ? 'block' : 'none';
  }
  // Hide the remove button once the upload starts.
  if (item.uploading) {
    var rm = tile.querySelector('.preview-remove');
    if (rm) rm.style.display = 'none';
  }
}

// Backwards-compatible alias — existing call sites that change the
// queue length (add/remove) still fire a full structure render.
function updateUploadPreview() {
  renderUploadPreviewStructure();
  updateGlobalUploadStatus();
}

// Drives the floating upload widget (right-bottom corner). Visible
// whenever any queue item is mid-upload. Aggregates byte progress
// across all in-flight uploads for the bar fill.
function updateGlobalUploadStatus() {
  var widget = document.getElementById('nbdUploadWidget');
  if (!widget) return;
  var queue = window._uploadQueue || [];
  // Hide widget when nothing is uploading.
  if (!_uploadInProgress()) {
    widget.classList.remove('active');
    syncUploadLift();
    return;
  }
  // Count the WHOLE batch (2026-09-25). Only started items used to count,
  // so a 3-photo batch read "1 / 1" on its first photo, as though the
  // photos still waiting did not exist. Settled items count as 100% so the
  // bar is how far through the batch the loop is.
  var total = _uploadBatchRunning ? queue.length : queue.filter(function(it){ return it && it.uploading; }).length;
  var settled = 0, failedN = 0, sum = 0;
  for (var i = 0; i < queue.length; i++) {
    var it = queue[i];
    if (!it) continue;
    if (it.done || it.failed) { settled++; sum += 100; if (it.failed) failedN++; }
    else if (it.uploading) sum += Math.min(100, it.progress || 0);
  }
  var pct = total ? Math.round(sum / total) : 0;
  var label = document.getElementById('nbdUploadWidgetLabel');
  var count = document.getElementById('nbdUploadWidgetCount');
  var fill = document.getElementById('nbdUploadWidgetBarFill');
  var reopen = document.getElementById('nbdUploadWidgetReopen');
  if (label) label.textContent = 'Uploading photos…';
  if (count) count.textContent = Math.min(settled + 1, total) + ' / ' + total + ' • ' + pct + '%'
    + (failedN ? ' • ' + failedN + ' failed' : '');
  if (fill) fill.style.width = pct + '%';
  // Only show the "View details" button when the modal is closed.
  // (uploadModal is nbdModal-managed now — open state is the .open class.)
  var modal = document.getElementById('uploadModal');
  var modalOpen = modal && modal.classList.contains('open');
  if (reopen) reopen.style.display = modalOpen ? 'none' : 'block';
  widget.classList.add('active');
  syncUploadLift();
}

// Toasts stack ABOVE the upload widget (2026-09-25, phone-audit follow-up
// from review:chrome). The widget and #toastContainer (customer-tasks-ui.js)
// both sit in the bottom-right corner at the same offset — on a phone both
// read --nbd-toast-bottom, on desktop 16px vs 20px — and the toast layer is
// higher, so a toast raised mid-upload covered "View details" for up to 9s.
// While the widget shows, publish its height + an 8px gap as
// --nbd-upload-lift; the toast container and the Voice Intel toast add it to
// their bottom offset, so the two stack instead of overlapping. A
// ResizeObserver catches every way the height changes (show/hide via .active,
// the reopen button toggling while the modal opens); updateGlobalUploadStatus
// also calls it directly for engines without one.
function syncUploadLift() {
  var widget = document.getElementById('nbdUploadWidget');
  var root = document.documentElement;
  // offsetHeight is 0 while the widget is display:none (no .active).
  var h = widget && widget.classList.contains('active') ? widget.offsetHeight : 0;
  if (h > 0) root.style.setProperty('--nbd-upload-lift', (h + 8) + 'px');
  else root.style.removeProperty('--nbd-upload-lift');
}
(function watchUploadWidget() {
  var widget = document.getElementById('nbdUploadWidget');
  if (!widget) return;
  if (typeof ResizeObserver === 'function') new ResizeObserver(syncUploadLift).observe(widget);
  syncUploadLift();
})();

window.removeFromQueue = function(index) {
  window._uploadQueue.splice(index, 1).forEach(_releaseUploadPreview);
  updateUploadPreview();
};

// Toggle the Upload button between its idle and busy labels (2026-09-25).
// This replaced `uploadBtn.textContent = 'Uploading...'` — the bug the
// document uploader had (see _setDocUploadBusy): textContent REPLACES an
// element's children, so the first upload deleted <span id="uploadCount">
// from the button for the life of the page. renderUploadPreviewStructure()
// returns early without that span, so from then on no batch previewed, and
// the reopened modal could not redraw a running one. The two labels are
// sibling spans in customer.html toggled with [hidden]; nothing inside the
// button is ever destroyed.
function _setPhotoUploadBusy(busy) {
  const btn = document.getElementById('uploadBtn');
  if (btn) btn.disabled = !!busy;
  const idle = document.getElementById('uploadBtnIdle');
  const work = document.getElementById('uploadBtnBusy');
  if (idle) idle.hidden = !!busy;
  if (work) work.hidden = !busy;
  // "You can close this" while a batch runs (J-021, 2026-12-14): the modal
  // looked like it had to stay up, so reps waited on it instead of working.
  const hint = document.getElementById('uploadBgHint');
  if (hint) hint.hidden = !busy;
}

// Photos upload a few at a time (J-021, 2026-12-14); one at a time made a
// 40-photo roof set a long wait. 3 keeps a phone's connection and memory
// comfortable. window.NBD_PHOTO_UPLOAD_CONCURRENCY (1–6) overrides it; the
// e2e rig sets 1 to hold exactly one photo in flight.
const PHOTO_UPLOAD_CONCURRENCY = 3;
function _photoUploadConcurrency() {
  const n = Number(window.NBD_PHOTO_UPLOAD_CONCURRENCY);
  return Number.isInteger(n) && n >= 1 && n <= 6 ? n : PHOTO_UPLOAD_CONCURRENCY;
}

// Leaving the page mid-batch stops the photos not yet sent, so the browser
// asks first — only while a batch runs (a standing beforeunload listener
// keeps some browsers from caching the page for Back).
function _photoUploadBeforeUnload(e) {
  if (!_uploadInProgress()) return undefined;
  e.preventDefault();
  e.returnValue = '';
  return '';
}

// The failure toast's reason, in words a rep can act on. A Storage error's
// raw message carries the full object path — uid and all, one unbreakable
// token — which ran off the side of the toast and read as noise.
function _uploadFailureReason(error) {
  const code = String((error && error.code) || '');
  if (code === 'storage/unauthorized' || code === 'storage/unauthenticated') return 'permission denied';
  if (code === 'storage/quota-exceeded') return 'storage is full';
  if (code === 'storage/retry-limit-exceeded' || (typeof navigator !== 'undefined' && navigator.onLine === false)) return 'no connection';
  const msg = String((error && error.message) || '').replace(/^Firebase Storage:\s*/, '');
  return msg ? (msg.length > 90 ? msg.slice(0, 87) + '…' : msg) : 'unknown error';
}

window.uploadPhotos = async function() {
  // 2026-09-25: a viewer is read-only (Jo's decision B; role-gate.js).
  if (window.NBDRole && !window.NBDRole.guard()) return;
  // One batch at a time: a second loop over the same queue would send every
  // photo twice. (The button is disabled while busy; this guards any other
  // caller.)
  if (_uploadBatchRunning) return;
  // The last batch's failed tiles were a record for the rep, not part of
  // this send (see the failure branch below).
  if (window._uploadQueue.some(function(it){ return it && it.failed; })) {
    window._uploadQueue.forEach(function(it){ if (it && it.failed) _releaseUploadPreview(it); });
    window._uploadQueue = window._uploadQueue.filter(function(it){ return it && !it.failed; });
    renderUploadPreviewStructure();
  }
  if (window._uploadQueue.length === 0) return;
  if (!window._customerId) {
    _cbNotify('Customer ID not found', 'error');
    return;
  }

  // The batch is the queue ARRAY itself, walked by index with its length
  // re-read on every pass, so a photo the rep adds from the reopened modal
  // joins it — if it lands before the batch's last photo settles; one that
  // lands after is staged in the modal for its own Upload tap
  // (_showStagedPhotos). Nothing may REPLACE window._uploadQueue while this
  // runs — that is exactly what "View details" did (see openUploadModal).
  // A few workers share one cursor (J-021, 2026-12-14): each takes the next
  // index, so the batch goes PHOTO_UPLOAD_CONCURRENCY at a time and a late
  // photo still joins.
  const batch = window._uploadQueue;
  _uploadBatchRunning = true;
  _setPhotoUploadBusy(true);
  window.addEventListener('beforeunload', _photoUploadBeforeUnload);
  let uploaded = 0, failed = 0, firstError = null;
  let cursor = 0;

  const worker = async () => {
    while (cursor < batch.length) {
      const i = cursor++;
      const item = batch[i];
      if (!item || item.uploading) continue;
      item.uploading = true;
      // Filed under the phase picked in the modal when it starts (J-021).
      if (!item.phase) item.phase = window._uploadPhase || null;
      // Render the structure once so the DOM has the bar/% nodes;
      // per-tick updates from uploadSinglePhoto are surgical.
      renderUploadPreviewStructure();
      updateGlobalUploadStatus();

      // One photo's failure is that photo's alone (2026-09-25). The whole
      // loop used to sit in one try, so the first error abandoned every
      // photo after it — never even sent — behind "Some uploads failed".
      try {
        await uploadSinglePhoto(item, i);
        item.progress = 100;
        item.done = true;
        uploaded++;
      } catch (error) {
        console.error('Upload error:', error);
        item.failed = true;
        failed++;
        if (!firstError) firstError = error;
      }
      updateUploadPreviewItem(i);
      updateGlobalUploadStatus();
    }
  };

  try {
    const workers = [];
    for (let w = 0; w < _photoUploadConcurrency(); w++) workers.push(worker());
    // allSettled: the flag must not drop while another worker still sends.
    (await Promise.allSettled(workers)).forEach(function(r) {
      if (r.status === 'rejected') console.error('[uploadPhotos] worker stopped:', r.reason);
    });
  } finally {
    _uploadBatchRunning = false;
    _setPhotoUploadBusy(false);
    window.removeEventListener('beforeunload', _photoUploadBeforeUnload);
  }

  // Report what actually happened (2026-09-25). The count came from a
  // snapshot of the queue taken BEFORE the loop, so a batch cut short still
  // toasted "✓ Uploaded 3 photos" over one saved photo.
  const attempted = uploaded + failed;
  if (failed > 0) {
    const head = uploaded
      ? 'Uploaded ' + uploaded + ' of ' + attempted + ' photos — ' + failed + ' failed'
      : (attempted === 1 ? 'The photo failed to upload' : 'All ' + attempted + ' photos failed to upload');
    if (window.showToast) window.showToast(head + ' (' + _uploadFailureReason(firstError) + ')', 'error');
    // The modal stays as it was (open or shut), and the photos that failed
    // stay in it, marked "Failed" (2026-09-25, #1773 review) — the queue
    // used to empty here, so the reopened modal was a blank drop zone and
    // the rep had to work out from memory which shots to pick again. A
    // record, not a retry: nothing re-sends a failed tile, so the Upload
    // button neither counts nor shows for them. Cancel dismisses them.
    _resetUploadQueue(true);
  } else {
    if (window.showToast) {
      window.showToast('✓ Uploaded ' + uploaded + ' photo' + (uploaded === 1 ? '' : 's'), 'success');
    }
    // The batch is done: clear it, then close the modal if the rep has it
    // open — the flag is down, so _uploadModalOnClose clears rather than keeps.
    _resetUploadQueue();
    closeUploadModal();
  }

  if (uploaded > 0) {
    // One shared fetch feeds both grids instead of two sequential,
    // independent getDocs() calls for the same just-uploaded lead's photos.
    try { await loadAllCustomerPhotos(window._customerId); } catch(e) {}
    // Reload timeline to show photo upload events. Its own try: a failed
    // refresh used to land in the upload catch and report saved photos as
    // failed uploads.
    try {
      const leadSnap3 = await window.getDoc(window.doc(window.db, 'leads', window._customerId));
      if (leadSnap3.exists() && window.loadTimeline) {
        await window.loadTimeline(window._customerId, leadSnap3.data());
      }
    } catch (e) {
      console.warn('[uploadPhotos] timeline refresh failed:', e && e.message);
    }
  }
};

async function uploadSinglePhoto(item, index) {
  const file = item.file;
  const timestamp = Date.now();
  // Storage rules (storage.rules, 2026-04-11 hardening) require
  // path `photos/{uid}/{file}`. The legacy `photos/{file}` path
  // was blocked by the default-deny rule at the bottom of the
  // rules file, which is why photo uploads were failing.
  const uid = window.auth?.currentUser?.uid;
  if (!uid) throw new Error('Not signed in — cannot upload');
  // Sanitize the filename: keep ASCII word chars, dots, dashes;
  // replace everything else with underscore. Prevents Unicode /
  // space / paren issues that can choke the storage path parser.
  const safeName = (file.name || 'upload').replace(/[^A-Za-z0-9._-]+/g, '_').substring(0, 120);
  const filename = `${window._customerId}_${timestamp}_${safeName}`;
  const storageRef = window.ref(window.storage, `photos/${uid}/${filename}`);

  // Durable enqueue BEFORE the network attempt (2026-09-14). Until now this
  // function went straight to uploadBytesResumable with no durable record —
  // PhotoEngine's own camera-capture flow (photo-engine.js openCamera's save
  // handler) has written every shot to IndexedDB first since the queue was
  // built, specifically because Storage retries a failed upload for up to
  // ten minutes by default and a reload/bfcache-restore in that window loses
  // whatever only lives in a local variable. This page never got that
  // protection: a no-signal photo taken here was lost outright, not merely
  // delayed. Best-effort — if the photos bundle or the durable store is
  // unavailable, upload proceeds exactly as before; this only ADDS
  // durability, it is not a new hard dependency for uploading at all.
  let _queueEntry = null;
  try {
    if (window.ScriptLoader && typeof window.ScriptLoader.loadBundle === 'function') {
      await window.ScriptLoader.loadBundle('photos');
    }
    if (window.PhotoEngine && typeof window.PhotoEngine.enqueueForRetry === 'function') {
      const outcome = await window.PhotoEngine.enqueueForRetry({
        blob: file, uid, leadId: window._customerId,
        tags: [], description: '', location: '',
        timestamp, uploadId: filename, preset: null,
      });
      if (outcome && outcome.entry) _queueEntry = outcome.entry;
    }
  } catch (e) {
    console.warn('[uploadSinglePhoto] durable enqueue skipped:', e?.message);
  }

  // Photo system Phase 2: kick off EXIF + slope inference IN PARALLEL
  // with the upload. The result lands while bytes are still flying;
  // we merge it into the photo doc when the upload completes. Failing
  // to parse EXIF (drone DNG, screenshot, stripped-metadata file) is
  // not fatal — the photo doc just lacks `exif` + `inferredLocation`.
  const ingestPromise = (window.PhotoSmartIngest
    && typeof window.PhotoSmartIngest.analyze === 'function')
    ? window.PhotoSmartIngest.analyze(file, window._currentLead || null)
        .catch(e => { console.warn('[smart-ingest] analyze failed:', e.message); return null; })
    : Promise.resolve(null);

  // The photo's own EXIF date + GPS -> capturedAt / geoLocation, read while
  // the bytes fly. PhotoEngine (the photos bundle loaded above) owns the read
  // and its 4 s ceiling, so this boot file carries one call (2026-11-09).
  // Without the bundle the doc is written as before, with no capturedAt.
  const exif = window.PhotoEngine?.photoExif?.(file, timestamp);

  const uploadTask = window.uploadBytesResumable(storageRef, file);

  // The progress callback below dereferences window._uploadQueue[index]
  // with an index captured when this upload STARTED, while its own callee
  // one line later (updateUploadPreviewItem) guards the identical read and
  // returns early when the slot is gone. The guard was added to the callee
  // and never to its caller. Anything that shortens the queue mid-flight — a
  // remove tap, a finished sibling — therefore threw a TypeError inside
  // Firebase's state_changed handler, killing progress updates for an upload
  // that was still running. Until 2026-09-07 the remove button made this easy
  // to hit: it shipped a trapped literal for its index and removed the wrong
  // photo, so reps tapped it repeatedly.
  //
  // Keep the guard cheap and keep updateUploadPreviewItem(index) close to the
  // 'state_changed' string: tests/smoke/crm.test.js:332 asserts the surgical
  // per-item update lives inside this handler, within 400 characters of it.
  return new Promise((resolve, reject) => {
    uploadTask.on('state_changed',
      (snapshot) => {
        // Progress tracking — surgical update (only the bar + % text
        // for this one item), plus the global floating widget.
        const progress = (snapshot.bytesTransferred / snapshot.totalBytes) * 100;
        if (window._uploadQueue?.[index]) window._uploadQueue[index].progress = progress;
        updateUploadPreviewItem(index);
        updateGlobalUploadStatus();
      },
      (error) => {
        console.error('Upload error:', error);
        reject(error);
      },
      async () => {
        // Upload complete - get download URL and save to Firestore
        try {
          const downloadURL = await window.getDownloadURL(uploadTask.snapshot.ref);
          // storagePath is the canonical Storage object name. The
          // image-pipeline Cloud Function (functions/image-pipeline.js)
          // looks up the photo doc by this field after generating
          // _thumb/_med/_full WebP variants — so the trigger can
          // stamp `urls: {thumb,med,full}` without cracking the
          // tokenized download URL.
          const storagePath = `photos/${uid}/${filename}`;

          // Wait for the parallel smart-ingest analysis. At this point
          // bytes have finished uploading; EXIF parsing on the head
          // 256KB of file usually finishes long before, so this is a
          // no-op await in the common case.
          const ingest = await ingestPromise;

          const photoDoc = {
            leadId: window._customerId,
            userId: window.auth.currentUser.uid,
            // Tenant key (claims.companyId || uid — the Phase-1.5 rule):
            // lets the dashboard thumbnail cache and team galleries find
            // this photo with one company-scoped query instead of a
            // per-lead parent lookup.
            companyId: window._userClaims?.companyId || window.auth.currentUser.uid,
            url: downloadURL,
            storagePath: storagePath,
            filename: file.name,
            size: file.size,
            type: file.type,
            // The canonical ordering field, and NOT optional. Firestore's
            // orderBy silently EXCLUDES documents missing the ordered field,
            // and both photo-engine getPhotosForLead and the dashboard's
            // Recent feed orderBy('createdAt') — so while this path stamped
            // only date + uploadedAt, every photo a rep uploaded from the
            // customer page was absent from those two views outright, and
            // scored 0 in the photo report's sort. `date` and `uploadedAt`
            // stay for the readers that still name them.
            createdAt: window.serverTimestamp(),
            date: window.serverTimestamp(),
            uploadedAt: window.serverTimestamp(),
            // null, not 'During'. pages/photo-review.js treats any truthy
            // phase as "already reviewed" (:150), hides it from the unsorted
            // filter (:229), and stops falling back to the classifier's
            // suggestion (:132) — so a fabricated default made every photo
            // from this page invisible to triage. Absence is honest and is
            // what lets Review & Sort and the AI suggestion do their job.
            // The phase the rep picked in the modal (J-021, 2026-12-14);
            // still null when none was picked (an older caller).
            phase: item.phase || window._uploadPhase || null,
            category: 'Property',
            // Empty at upload time, deliberately. #uploadDamageType,
            // #uploadLocation and the severity selector never existed — the
            // modal is a drop zone, a preview strip and an Upload button —
            // so these read undefined and collapsed to '' anyway. Written
            // honestly rather than through dead lookups. The rep sets them
            // afterwards in the Edit Photo popup or in Review & Sort, and
            // location is still backfilled from EXIF below when the heading
            // and roof polygon are available.
            damageType: '',
            severity: '',
            location: '',
            ...(await exif)
          };

          if (ingest && ingest.exif) {
            // Strip undefined-valued fields so Firestore doesn't choke.
            const e = {};
            for (const k of Object.keys(ingest.exif)) {
              if (ingest.exif[k] !== undefined && ingest.exif[k] !== null) e[k] = ingest.exif[k];
            }
            if (Object.keys(e).length) photoDoc.exif = e;
          }
          if (ingest && ingest.inferredLocation) {
            photoDoc.inferredLocation = ingest.inferredLocation;
            // If the rep hasn't manually typed a location, prefill the
            // location field with the inferred one. They can override
            // in the Review UI (Phase 4) — this just gives the field
            // a sensible default at upload time so the photo isn't
            // un-located if the rep never opens Review.
            if (!photoDoc.location) {
              photoDoc.location = ingest.inferredLocation.label;
            }
          }

          const newPhotoRef = await window.addDoc(window.collection(window.db, 'photos'), photoDoc);

          // Photo system Phase 3: fire-and-forget AI classification.
          // analyzePhotoVision writes the suggestion back to the photo
          // doc as `aiSuggestion`, so the Review UI (Phase 4) just
          // reads it from Firestore. Capped at $10/lead + $50/user/mo
          // server-side; UI listens for nbd:ai-classify-skipped to
          // surface cap-reached toasts. We don't await — keeps the
          // upload progress UI snappy.
          if (window.PhotoAIClassifier && newPhotoRef && newPhotoRef.id) {
            window.PhotoAIClassifier.classify(newPhotoRef.id).catch(() => {});
          }

          // Upload + Firestore write both succeeded — clear the durable
          // queue entry so a later background drain (an 'online' event, or
          // this bundle loading again on a future visit) does not re-attempt
          // an upload that already landed. A memory-only fallback entry (no
          // .id — the durable store was unavailable when this photo was
          // taken) has nothing in IndexedDB to remove; it is left to expire
          // with the page the same way it always has.
          if (_queueEntry?.id != null && window.NBDPhotoQueueStore
              && typeof window.NBDPhotoQueueStore.remove === 'function') {
            try { await window.NBDPhotoQueueStore.remove(_queueEntry.id); }
            // Harmless: the worst case is one redundant future retry. (Said here,
            // not in the log line, to keep the customer page's boot bytes, 2026-11-09.)
            catch (e) { console.warn('[uploadSinglePhoto] queue cleanup failed:', e?.message); }
          }

          resolve();
        } catch (error) {
          reject(error);
        }
      }
    );
  });
}


// ============================================
// ESTIMATE DETAIL MODAL
// ============================================

window._currentEstimateId = null;

window.viewEstimate = function(estimateId) {
  const estimate = (window._customerEstimates || []).find(e => e.id === estimateId);
  if (!estimate) {
    _cbNotify('Estimate not found', 'error');
    return;
  }

  window._currentEstimateId = estimateId;

  // Phase 1a (RoofLink rebuild): the shared preview sheet understands BOTH
  // estimate shapes. The legacy modal below reads the classic fields only
  // (lineItems/title/amount), so a V2 doc (rows/name/grandTotal) rendered
  // as "Untitled, $0, no lines" — the reported can't-preview-Joe's-
  // estimates bug. Legacy modal stays as the fallback if the module
  // didn't load.
  if (window.EstimatePreview) {
    window.EstimatePreview.open(estimate, {
      onEdit: function () {
        window.location.href = '/pro/dashboard?edit=' + encodeURIComponent(window._customerId) + '&est=' + encodeURIComponent(estimateId);
      },
      onArchive: async function () {
        const ask = window.nbdConfirm || ((m) => Promise.resolve(window.confirm(m)));
        if (!(await ask('Archive this estimate? It will be hidden but never permanently deleted.'))) return;
        try {
          // SOFT DELETE + lead sync — never deleteDoc on estimates (standing rule).
          await _archiveCustomerEstimate(estimateId);
        } catch (error) {
          console.error('Archive error:', error);
          _cbNotify('Could not archive estimate: ' + ((error && error.message) || 'unknown error'), 'error');
        }
      }
    });
    return;
  }

  const esc = window.nbdEsc || (s => String(s == null ? '' : s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])));

  // Parse line items if they exist
  let lineItemsHTML = '';
  if (estimate.lineItems && Array.isArray(estimate.lineItems) && estimate.lineItems.length > 0) {
    lineItemsHTML = `
      <div class="cbx-mb20">
        <div class="cbx-caps10">Line Items</div>
        <div class="cbx-panel">
          ${estimate.lineItems.map(item => `
            <div class="cbx-line">
              <div>
                <div class="cbx-line-name">${esc(item.description || item.name || 'Item')}</div>
                ${item.quantity ? `<div class="cbx-m11">Qty: ${esc(item.quantity)} ${esc(item.unit || '')}</div>` : ''}
              </div>
              <div class="cbx-line-amt">
                ${item.amount ? `$${parseFloat(item.amount).toLocaleString()}` : '—'}
              </div>
            </div>
          `).join('')}
        </div>
      </div>
    `;
  }
  
  // Build pricing breakdown
  const subtotal = parseFloat(estimate.subtotal || estimate.amount || 0);
  const tax = parseFloat(estimate.tax || 0);
  const total = parseFloat(estimate.total || estimate.amount || 0);
  
  const pricingHTML = `
    <div class="cbx-panel16">
      <div class="cbx-sum-row">
        <div class="cbx-m13">Subtotal</div>
        <div class="cbx-v14">$${subtotal.toLocaleString()}</div>
      </div>
      ${tax > 0 ? `
        <div class="cbx-sum-row">
          <div class="cbx-m13">Tax</div>
          <div class="cbx-v14">$${tax.toLocaleString()}</div>
        </div>
      ` : ''}
      <div class="cbx-rule"></div>
      <div class="cbx-between">
        <div class="cbx-total-label">Total</div>
        <div class="cbx-total">$${total.toLocaleString()}</div>
      </div>
    </div>
  `;
  
  // Estimate metadata
  const createdDate = estimate.createdAt?.toDate ? estimate.createdAt.toDate().toLocaleDateString() : '—';
  const status = estimate.status || 'Draft';
  const statusColor = {
    'Draft': 'var(--m)',
    'Sent': 'var(--blue)',
    'Approved': 'var(--green)',
    'Rejected': 'var(--red)'
  }[status] || 'var(--m)';
  
  const metadataHTML = `
    <div class="cbx-meta-grid">
      <div>
        <div class="cbx-k">Title</div>
        <div class="cbx-v14">${esc(estimate.title || 'Untitled Estimate')}</div>
      </div>
      <div>
        <div class="cbx-k">Status</div>
        <div style="font-size:13px;font-weight:600;color:${statusColor};">${esc(status)}</div>
      </div>
      <div>
        <div class="cbx-k">Created</div>
        <div class="cbx-fs13">${esc(createdDate)}</div>
      </div>
      <div>
        <div class="cbx-k">Estimate #</div>
        <div class="cbx-mono">${esc(String(estimate.id || '').substring(0,8).toUpperCase())}</div>
      </div>
    </div>
  `;

  // Notes — escape + convert newlines to <br>
  const notesBodyHtml = estimate.notes ? esc(estimate.notes).replace(/\n/g, '<br>') : '';
  const notesHTML = notesBodyHtml ? `
    <div class="cbx-mb20">
      <div class="cbx-caps8">Notes</div>
      <div class="cbx-notes">
        ${notesBodyHtml}
      </div>
    </div>
  ` : '';
  
  // Assemble modal content
  document.getElementById('estimateModalContent').innerHTML = metadataHTML + lineItemsHTML + notesHTML + pricingHTML;
  
  // Wire up action buttons
  document.getElementById('editEstimateBtn').onclick = () => {
    // Navigate to dashboard estimate builder with this lead pre-loaded
    window.location.href = `/pro/dashboard?edit=${window._customerId}&est=${estimateId}`;
  };
  
  document.getElementById('deleteEstimateBtn').onclick = async () => {
    const ask = window.nbdConfirm || ((m) => Promise.resolve(window.confirm(m)));
    if (!(await ask('Archive this estimate? It will be hidden but never permanently deleted.'))) return;

    try {
      // SOFT DELETE + lead sync — never use deleteDoc on estimates (standing rule: never lose a job)
      await _archiveCustomerEstimate(estimateId);
      // Close the viewer (not the create modal). Pre-fix this called
      // closeEstimateModal() which would have hidden the wrong modal
      // even if the viewer had been working.
      closeEstimateViewerModal();
    } catch (error) {
      console.error('Archive error:', error);
      _cbNotify('Could not archive estimate: ' + ((error && error.message) || 'unknown error'), 'error');
    }
  };
  
  // Show viewer modal (NOT the same as #estimateModal, which is the
  // create-estimate form). Pre-fix this targeted #estimateModal and
  // tried to render into a non-existent #estimateModalContent inside it.
  // onClose clears the working estimate id on any dismiss (Close button, Esc,
  // backdrop) so a stale id can't leak into a later edit/delete action.
  window.nbdModal.open('estimateViewerModal', { onClose: function() {
    window._currentEstimateId = null;
  } });
};

window.closeEstimateModal = function() {
  // Backwards-compat: keep the old name so any external callers still
  // dismiss the create modal as before. (onClose in openEstimateModal
  // nulls _currentEstimateId on every dismiss path.)
  window.nbdModal.close('estimateModal');
};

window.closeEstimateViewerModal = function() {
  window.nbdModal.close('estimateViewerModal');
};


// ============================================
// EXPORT ESTIMATE AS PDF
// ============================================
window.exportCustomerEstimate = async function(estimateId) {
  if (!estimateId || !window._customerEstimates) {
    if (typeof showToast === 'function') showToast('Estimate not found', 'error');
    return;
  }
  const est = window._customerEstimates.find(e => e.id === estimateId);
  if (!est) { if (typeof showToast === 'function') showToast('Estimate not found', 'error'); return; }

  try {
    // PR 2b3: jsPDF lazy-loads via the pdfexport bundle (~1.1 MB off boot).
    if (typeof window.jspdf === 'undefined' && window.ScriptLoader) {
      await window.ScriptLoader.loadBundle('pdfexport');
    }
    if (typeof window.jspdf === 'undefined') {
      if (typeof showToast === 'function') showToast('PDF tools failed to load — retry.', 'error');
      return;
    }
    const { jsPDF } = window.jspdf;
    const pdf = new jsPDF('p', 'mm', 'letter');
    const pw = pdf.internal.pageSize.getWidth();
    let y = 20;

    // Branding — tenant-aware (Phase B). This export hardcoded NBD's legal name
    // and navy, so a homeowner of ANY other tenant received a quote carrying
    // Joe's company. Same resolver + hex idiom as customer-photo-report-generator.js;
    // NBD renders byte-identical (its own colors ARE #1A3057 / #BD5728).
    const _b = (window._brand && window._brand()) || {};
    const _isNbd = (!_b.legalName && !_b.notPlatform) || _b.legalName === 'No Big Deal Home Solutions';
    const _hx = (h) => { const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(String(h || '')); return m ? [parseInt(m[1],16), parseInt(m[2],16), parseInt(m[3],16)] : null; };
    const _pri = (!_isNbd && _hx(_b.colors && _b.colors.primary)) || [26, 48, 87];   // #1A3057 navy
    const _acc = (!_isNbd && _hx(_b.colors && _b.colors.accent)) || [189, 87, 40];  // #BD5728 orange
    const _legalName = _isNbd ? 'No Big Deal Home Solutions' : String(_b.legalName || '');

    // Header
    pdf.setFillColor(_pri[0], _pri[1], _pri[2]);
    pdf.rect(0, 0, pw, 28, 'F');
    pdf.setTextColor(255, 255, 255);
    pdf.setFontSize(18);
    pdf.text(_legalName, 14, 14);
    pdf.setFontSize(9);
    pdf.text('ESTIMATE', 14, 22);
    pdf.setFontSize(9);
    pdf.text(new Date().toLocaleDateString(), pw - 14, 14, { align: 'right' });
    y = 38;

    // Customer info
    const lead = window._currentLead || {};
    pdf.setTextColor(30, 30, 30);
    pdf.setFontSize(11);
    pdf.text(`Customer: ${(lead.firstName || '') + ' ' + (lead.lastName || '')}`.trim(), 14, y); y += 6;
    if (lead.address) { pdf.text(`Address: ${lead.address}`, 14, y); y += 6; }
    if (lead.phone) { pdf.text(`Phone: ${lead.phone}`, 14, y); y += 6; }
    y += 4;

    // Estimate details. Title reads through the two-shape helper: V2 docs name
    // the estimate in `name`, Classic docs in `title`.
    const _rowsApi = window.NBDCustomerEstimateRows;
    pdf.setFontSize(13);
    pdf.setTextColor(_acc[0], _acc[1], _acc[2]);
    pdf.text((_rowsApi && typeof _rowsApi.estimateName === 'function')
      ? _rowsApi.estimateName(est)
      : (est.title || est.name || est.addr || 'Estimate'), 14, y); y += 8;
    // Homeowner PDF: no "Tier: BETTER" line when no tier applies (2026-09-25).
    const tier = (_rowsApi && typeof _rowsApi.tierApplies === 'function' && _rowsApi.tierApplies(est) === false)
      ? '' : (est.tier || est.tierName || '');
    if (tier) { pdf.setFontSize(9); pdf.setTextColor(100,100,100); pdf.text(`Tier: ${tier.toUpperCase()}`, 14, y); y += 6; }

    // Customer-facing lines at RETAIL. Reading est.lineItems ONLY printed a
    // homeowner PDF with no lines at all for V2 docs (rows/name/grandTotal — the
    // default for every new estimate): a header, the customer block and a Total.
    // buildDisplayRows is the shared derivation (rows[].retailTotal →
    // material×(1+markup)+labor → face value, plus the O&P line that makes the
    // lines foot to the subtotal); pre-sweep V2 rows hold the internal COST basis
    // in rate/total, so printing est.rows verbatim would expose the margin.
    // If that script is missing we fail CLOSED for margin data: V2-priced docs
    // print no lines (the Total still renders), classic rows/lineItems still do.
    // buildDisplayRows deliberately returns NO rows for per-SQ docs, whose rows
    // are the internal cost basis — empty rows AND no lineItems is the correct
    // summary-only render, not an error.
    const _hasV2Cost = Number.isFinite(Number(est.materialMarkupPct))
      || est.priceMode === 'per-sq' || est.prices != null;
    const displayRows = (_rowsApi && typeof _rowsApi.buildDisplayRows === 'function')
      ? _rowsApi.buildDisplayRows(est)
      : (_hasV2Cost ? [] : (est.rows || []));
    const lineItems = Array.isArray(est.lineItems) ? est.lineItems : [];
    // One print shape for both doc families: {desc, qty, rate(string), total(number)}.
    const printRows = displayRows.length
      ? displayRows.map(r => ({
          desc:  r.desc || r.description || '—',
          qty:   r.qty == null ? '' : r.qty,
          rate:  r.rate == null ? '' : r.rate,
          total: Number(r.total) || 0
        }))
      : lineItems.map(item => ({
          desc:  item.description || item.name || '—',
          qty:   item.qty || item.quantity || 1,
          rate:  '$' + (parseFloat(item.unitPrice || item.price || 0) || 0).toFixed(2),
          total: parseFloat(item.total || item.lineTotal || 0) || 0
        }));

    if (printRows.length > 0) {
      pdf.setFontSize(9);
      pdf.setTextColor(100,100,100);
      pdf.text('DESCRIPTION', 14, y);
      pdf.text('QTY', 120, y);
      pdf.text('PRICE', 150, y);
      pdf.text('TOTAL', 180, y);
      y += 2;
      pdf.setDrawColor(200, 200, 200);
      pdf.line(14, y, pw - 14, y);
      y += 5;

      pdf.setTextColor(30, 30, 30);
      printRows.forEach(r => {
        if (y > 250) { pdf.addPage(); y = 20; }
        pdf.text(String(r.desc).substring(0, 40), 14, y);
        pdf.text(String(r.qty), 125, y);
        pdf.text(String(r.rate), 148, y);
        pdf.text('$' + r.total.toFixed(2), 178, y);
        y += 6;
      });
      y += 4;
      pdf.line(14, y, pw - 14, y); y += 6;
    }

    // Totals
    pdf.setFontSize(12);
    pdf.setTextColor(_pri[0], _pri[1], _pri[2]);
    const total = (_rowsApi && typeof _rowsApi.estimateValue === 'function')
      ? _rowsApi.estimateValue(est)
      : (Number(est.grandTotal != null ? est.grandTotal : est.total != null ? est.total : est.amount) || 0);
    pdf.text(`Total: $${total.toLocaleString()}`, pw - 14, y, { align: 'right' });

    // Notes
    if (est.notes) {
      y += 12;
      pdf.setFontSize(9);
      pdf.setTextColor(100,100,100);
      pdf.text('Notes:', 14, y); y += 5;
      pdf.setTextColor(60,60,60);
      const noteLines = pdf.splitTextToSize(est.notes, pw - 28);
      pdf.text(noteLines, 14, y);
    }

    const custName = ((lead.firstName || '') + '_' + (lead.lastName || '')).trim().replace(/\s+/g, '_') || 'customer';
    // Doc-number prefix is per-tenant too — a non-NBD download shouldn't land
    // in the homeowner's folder named NBD_*.
    // Tenant-resolved, PREFERRING the hydration-gated resolver. `_isNbd` below
    // comes from the brand doc, which reads as NBD for every tenant until
    // company-profile hydration completes — that is the leak. The resolver
    // gates on hydration AND on platform identity, so a hydrated tenant gets
    // its own prefix and never NBD.
    //
    // The sync derivation is kept as the FALLBACK, not replaced by an empty
    // prefix. Dropping it entirely regressed customer-estimate-rows.test.js,
    // which requires "NBD_Estimate_…" for NBD and "ACME_Estimate_…" for a
    // tenant: a filename with no prefix at all is a different bug, and that
    // test encodes real product behaviour. This ordering strictly improves the
    // hydrated case and never regresses the unhydrated one.
    const _estBase = `Estimate_${custName}_${estimateId.slice(0, 6)}.pdf`;
    const _estSync = _isNbd ? 'NBD' : (String(_b.docPrefix || '').replace(/[^A-Za-z0-9]+/g, '') || 'Estimate');
    let _estResolved = '';
    try {
      if (window._tenantFilePrefix) _estResolved = await window._tenantFilePrefix();
    } catch (_) { _estResolved = ''; }
    pdf.save(`${_estResolved || _estSync}_${_estBase}`);
    if (typeof showToast === 'function') showToast('Estimate PDF exported', 'ok');
  } catch (e) {
    console.error('Estimate export failed:', e);
    if (typeof showToast === 'function') showToast('Export failed — ' + e.message, 'error');
  }
};
// ── END EXPORT ─────────────────────────────────────────────────────────────

// ============================================
// GENERATE WARRANTY CERTIFICATE FROM ESTIMATE
// ============================================
window.generateCertFromEstimate = async function(estimateId) {
  if (!estimateId || !window._customerEstimates) {
    if (typeof showToast === 'function') showToast('Estimate not found', 'error');
    return;
  }
  const _savedEst = window._customerEstimates.find(e => e.id === estimateId);
  if (!_savedEst) { if (typeof showToast === 'function') showToast('Estimate not found', 'error'); return; }
  // A certificate certifies what was SIGNED (Jo, 2026-10-15: warranty terms
  // lock at signing): a tier, siding package or repair box changed after
  // signing never reaches it until the homeowner re-signs. Same rule as
  // doc-preflight.js's warranty certificate.
  const _spApi = window.NBDCustomerEstimateRows;
  const est = (_spApi && typeof _spApi.hasUnsignedChanges === 'function' && _spApi.hasUnsignedChanges(_savedEst))
    ? _spApi.signedView(_savedEst) : _savedEst;

  // Job-type warranty (2026-09-25). A Job Template estimate's workmanship
  // warranty comes from its job type, not a roofing tier: this certificate
  // said "Lifetime Workmanship" on gutter and repair jobs. null for every
  // other estimate (and roofing), which keeps the lifetime certificate below.
  const _jw = (window.NBDCustomerEstimateRows?.estimateWarranty?.(est)) || null;
  const _jobW = (_jw && _jw.text !== null) ? _jw : null;
  if (_jobW && !_jobW.text) {
    if (typeof showToast === 'function') showToast('This estimate carries no workmanship warranty, so there is no warranty to certify.', 'error');
    return;
  }

  const lead = window._currentLead || {};
  // SECURITY: firstName/lastName/address come from public lead intake, and
  // est.title re-carries the address. This HTML is written via document.write
  // into a window.open('','_blank') popup that inherits THIS dashboard's origin
  // (no sandbox, no CSP) — an unescaped value is stored XSS executing in the
  // logged-in rep's session. Escape every attacker-controlled field.
  const esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const custName = esc(((lead.firstName || '') + ' ' + (lead.lastName || '')).trim() || 'Customer');
  // A LOCAL calendar day, built from parts. toISOString() gave tomorrow after
  // 8 pm Eastern, and new Date('YYYY-MM-DD') reads UTC midnight — the
  // certificate printed the completion date a day early.
  const _now = new Date();
  const _sd = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(lead.scheduledDate || ''));
  const installDay = _sd ? new Date(+_sd[1], +_sd[2] - 1, +_sd[3]) : new Date(_now.getFullYear(), _now.getMonth(), _now.getDate());
  // GBB audit, 2026-09-09: was a hardcoded `warrantyYears = 5` regardless of
  // which tier the estimate underneath was actually sold at. Jo, 2026-10-06
  // (final): each package carries a WRITTEN labor warranty — Economy 1,
  // Standard 5, Preferred 10, Elite 20 years (estimate-config.js
  // TIER_LABOR_YEARS, read through TIER_DISPLAY) — and every NBD job also
  // carries the NBD Pledge, a promise that is never a "lifetime warranty".
  // A job-type warranty has no tier; a new roofing template estimate prints
  // the tier wording its flow always saved ('better').
  const _tierKey = _jobW ? '' : (_jw ? _jw.wordingTier : String(est.tier || est.tierName || '').toLowerCase());
  const _cfg = window.NBD_ESTIMATE_CONFIG;
  const tierLabelStr = (_cfg && typeof _cfg.tierLabel === 'function')
    ? _cfg.tierLabel(_tierKey) : ({ economy: 'Economy', good: 'Standard', better: 'Preferred', best: 'Elite', beyond: 'Beyond' })[_tierKey] || '';
  let warrantyBlurb = (_cfg && typeof _cfg.tierWarrantyBlurb === 'function')
    ? _cfg.tierWarrantyBlurb(_tierKey) : '';
  // No GAF System Plus on a roof that is not GAF shingles (tenant-rules.js, 2026-12-22).
  if (window.NBDTenantRules?.gafSystemPlusFits && !window.NBDTenantRules.gafSystemPlusFits([].concat(est.rows || [], est.lineItems || []))) warrantyBlurb = window.NBDTenantRules.withoutSystemPlus(warrantyBlurb);
  // TIER_DISPLAY when loaded, else the same facts by key (pinned equal to
  // TIER_LABOR_YEARS by tests/warranty-pledge-labor-years-2026-10-06.test.js).
  // Economy: the shingle maker's standard limited warranty, NO system
  // warranty. Beyond adds TAMKO's HailGuard hail warranty.
  const _tierW = (_cfg && _cfg.TIER_DISPLAY && _cfg.TIER_DISPLAY[_tierKey] && _cfg.TIER_DISPLAY[_tierKey].warranty)
    || ({ economy: { workmanshipYears: 1, systemWarranty: false }, good: { workmanshipYears: 5 }, better: { workmanshipYears: 10 },
      best: { workmanshipYears: 20 }, beyond: { workmanshipYears: 20, hailWarranty: true } })[_tierKey] || {};
  const _tierYears = Number(_tierW.workmanshipYears) > 0 ? Number(_tierW.workmanshipYears) : 0;
  // NBD's Pledge and years are NBD's own (Jo, 2026-10-06). Another company
  // prints ITS OWN configured warranty sentence, or no workmanship line at
  // all — never NBD's terms.
  const _TRc = window.NBDTenantRules;
  const _certNbd = !(_TRc && typeof _TRc.isPlatformTenant === 'function' && _TRc.isPlatformTenant() === false);
  const _certOwnW = (!_certNbd && typeof _TRc.ownWarrantyText === 'function') ? (_TRc.ownWarrantyText(_tierKey) || '') : '';
  const _certPledge = !_certNbd ? ''
    // Joe, 2026-12-25; same text as warranty-cert.js. No package on a gutter or repair job.
    : (_jobW ? 'NBD Pledge: Written workmanship warranty for your job, spelled out clearly on this certificate.'
      : 'NBD Pledge: Written workmanship warranty and the manufacturer material warranty for your package, spelled out clearly on this certificate and in your estimate.');
  const _roofPeriod = !_certNbd ? (_certOwnW ? 'As stated below' : '')
    : (_tierYears ? _tierYears + '-Year Written Workmanship (Labor)' : 'Written Workmanship (Labor) — see your estimate');
  const _roofBody = !_certNbd ? _certOwnW
    : ((_tierYears
      ? 'Written workmanship warranty: this warranty covers defects in workmanship for ' + (_tierYears === 1 ? 'one (1) year' : _tierYears + ' years') + ' from the completion date.'
      : 'Written workmanship warranty: per your package — see your estimate.')
      + (_tierW.systemWarranty === false ? ' The shingles carry the manufacturer\'s standard limited warranty; no system warranty is included.' : '')
      + (_tierW.hailWarranty ? ' The TAMKO HailGuard shingles also carry TAMKO\'s HailGuard hail warranty (manufacturer terms apply).' : ''));

  // Accent is a literal here, not var(--orange): this popup links only
  // nbd-mobile.css, which never DECLARES --orange (it only reads it with a
  // fallback). Every var(--orange) resolved to nothing, which made the Print
  // button's background transparent — white text on the white certificate. The
  // theme tokens live on the app shell, which a document.write popup never loads.
  //
  // Print Certificate is wired by a <script> injected into the popup document,
  // the same way warranty-cert.js:250 does it. The button carried
  // data-action="print", but this page's delegated click listener lives in the
  // PARENT document and cannot see a click inside the popup, so it was dead. A
  // popup written by document.write is not a /pro page under the site CSP, so
  // the no-inline-script rule doesn't reach it (warranty-cert.js is precedent).
  // The certificate opens in a popup whose only stylesheet is nbd-mobile.css,
  // which never DECLARES --orange — so var(--orange) resolved to nothing there
  // and the accent rendered white-on-white. Resolve the tenant's accent from
  // THIS document (where the theme engine has set it) and interpolate a literal
  // into the popup. That keeps the popup on-theme for white-label tenants
  // instead of hardcoding NBD orange, and satisfies the bare-hex drift guard
  // in tests/crm-theme-contract.test.js.
  // The manufacturer warranty THIS job bought, on its own line (2026-10-06):
  // the package's warranty plus any extended manufacturer warranty sold on the
  // estimate. Nothing known → "per manufacturer — see your estimate".
  const _certItems = (window.NBDCustomerEstimateRows && typeof window.NBDCustomerEstimateRows.buildDocLineItems === 'function'
    && window.NBDCustomerEstimateRows.buildDocLineItems(est)) || est.lineItems || [];
  const _mfgLine = _jobW ? '' : ((_TRc && typeof _TRc.warrantyLines === 'function')
    ? _TRc.warrantyLines({ tier: _tierKey, isNbd: _certNbd, lineItems: _certItems, extendedWarranty: est.extendedWarranty || lead.extendedWarranty || null }).manufacturer
    : 'Manufacturer warranty: per manufacturer — see your estimate');
  // The certificate wears THIS company's identity (companyProfile/{companyId},
  // via window._brand()): it printed NBD's logo, name and an "NBD-" number
  // for every company. NBD stays byte-identical. Another company: its own
  // legal name / seal / logo, never NBD's — a brand that still resolves to
  // NBD's defaults (profile not set up) prints no name and no logo rather
  // than someone else's. Every field is escaped where it is printed.
  try {
    if (window._companyProfileLoaded !== true && typeof window._loadCompanyProfile === 'function') await window._loadCompanyProfile();
  } catch (_) { /* render with what is available */ }
  const _NBD_NAME = 'No Big Deal Home Solutions';
  const _certBrand = (typeof window._brand === 'function' && window._brand()) || {};
  const _ownName = (!_certNbd && _certBrand.legalName && _certBrand.legalName !== _NBD_NAME) ? String(_certBrand.legalName) : '';
  const _coName = _certNbd ? _NBD_NAME : _ownName;
  const _coMark = _certNbd ? 'NBD' : (_ownName ? String(_certBrand.seal || '') : '');
  const _logoRaw = _certNbd ? '/assets/images/nbd-logo-light-bg.png' : (_ownName ? String(_certBrand.logoUrl || '') : '');
  // Only an https:// or root-relative image — never javascript:/data: from a profile field.
  const _logoSrc = /^(https:\/\/|\/(?!\/))/i.test(_logoRaw) ? _logoRaw : '';
  let _certPfx = _certNbd ? 'NBD' : 'CUS';
  try {
    if (typeof window._tenantIdPrefix === 'function') _certPfx = String((await window._tenantIdPrefix()) || _certPfx);
  } catch (_) { /* keep the fallback */ }
  if (!_certNbd && _certPfx.toUpperCase() === 'NBD') _certPfx = 'CUS';
  const accent = (getComputedStyle(document.documentElement)
    .getPropertyValue('--orange') || '').trim() || '#BD5728';
  // The installed iPhone app (window._iosApp) has one window, so no popup there: the certificate opens in the
  // in-app document viewer (Share PDF / Preview PDF), without the popup's own Print button and its script.
  const _inApp = window._iosApp === true;
  const html = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Warranty Certificate — ${custName}</title>
<style>
  *{margin:0;padding:0;box-sizing:border-box;}
  body{font-family:'Georgia',serif;background:#f8f6f1;display:flex;justify-content:center;align-items:center;min-height:100vh;min-height:100dvh;padding:20px;}
  .cert{background:#fff;border:3px double ${accent};padding:50px 60px;max-width:700px;width:100%;text-align:center;position:relative;}
  .cert::before{content:'';position:absolute;inset:8px;border:1px solid #d4a017;pointer-events:none;}
  .logo{font-family:'Arial Black',sans-serif;font-size:28px;color:${accent};letter-spacing:3px;margin-bottom:4px;}
  .logo-sub{font-size:11px;color:${accent};letter-spacing:4px;text-transform:uppercase;margin-bottom:30px;}
  h1{font-size:32px;color:${accent};margin-bottom:6px;letter-spacing:2px;}
  .seal{font-size:14px;color:#666;margin-bottom:30px;letter-spacing:1px;}
  .details{text-align:left;margin:24px 0;padding:20px;background:#fafaf8;border:1px solid #e8e4d8;border-radius:4px;}
  .row{display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px dotted #ddd;}
  .row:last-child{border:none;}
  .label{color:#888;font-size:13px;}
  .value{color:${accent};font-weight:bold;font-size:14px;}
  .footer{margin-top:30px;display:flex;justify-content:space-between;align-items:flex-end;}
  .sig{text-align:center;}
  .sig-line{width:180px;border-top:1px solid #333;margin-top:40px;padding-top:6px;font-size:11px;color:#888;}
  .print-btn{margin-top:24px;padding:12px 32px;background:${accent};color:#fff;border:none;border-radius:6px;font-size:14px;cursor:pointer;}
  @media print{.print-btn{display:none;} body{background:#fff;} .cert{border:3px double ${accent};}}
</style><link rel="stylesheet" href="/assets/css/nbd-mobile.css">
</head><body>
<div class="cert">
  ${_logoSrc ? `<img src="${esc(_logoSrc)}" alt="${esc(_coName)}" style="height:64px;width:auto;display:block;margin:0 auto 10px;" loading="lazy" decoding="async" />` : ''}
  ${_coMark ? `<div class="logo">${esc(_coMark)}</div>` : ''}
  ${_coName ? `<div class="logo-sub">${esc(_coName)}</div>` : ''}
  <h1>WARRANTY CERTIFICATE</h1>
  <div class="seal">Certificate of Workmanship Warranty</div>
  <div class="details">
    <div class="row"><span class="label">Customer</span><span class="value">${custName}</span></div>
    <div class="row"><span class="label">Property</span><span class="value">${esc(lead.address || '—')}</span></div>
    <div class="row"><span class="label">Work Performed</span><span class="value">${esc(est.title || (_jobW && est.name) || 'Roofing Installation')}</span></div>
    <div class="row"><span class="label">Completion Date</span><span class="value">${installDay.toLocaleDateString('en-US',{year:'numeric',month:'long',day:'numeric'})}</span></div>
    ${tierLabelStr ? `<div class="row"><span class="label">Guarantee Tier</span><span class="value">${esc(tierLabelStr)}</span></div>` : ''}
    ${(_jobW || _roofPeriod) ? `<div class="row"><span class="label">Warranty Period</span><span class="value">${_jobW ? esc(_jobW.years ? _jobW.years + '-Year Workmanship' : 'As stated below') : esc(_roofPeriod)}</span></div>` : ''}
    ${_mfgLine ? `<div class="row"><span class="label">Manufacturer Warranty</span><span class="value">${esc(_mfgLine.replace(/^Manufacturer warranty:\s*/, ''))}</span></div>` : ''}
    ${warrantyBlurb ? `<div class="row"><span class="label">${_tierYears ? 'Coverage' : 'Transferability'}</span><span class="value">${esc(warrantyBlurb)}</span></div>` : ''}
    ${_certPledge ? `<div class="row"><span class="label">NBD Pledge</span><span class="value">${esc(_certPledge.replace(/^NBD Pledge:\s*/, ''))}</span></div>` : ''}
    <div class="row"><span class="label">Certificate #</span><span class="value">${esc(_certPfx)}-${esc(String(estimateId).slice(0,8).toUpperCase())}</span></div>
  </div>
  <p style="font-size:12px;color:#666;line-height:1.7;margin:20px 0;">This certificate warrants that all work performed by ${esc(_coName || 'your contractor')} at the above property was completed using industry-standard materials and craftsmanship. ${_jobW ? esc(_jobW.text) + (/\d+-year/i.test(_jobW.text) ? ' Defects in the workmanship it covers, appearing within that period, will be repaired at no cost to you.' : '') : esc(_roofBody)}${_certPledge ? ' ' + esc(_certPledge) : ''}</p>
  <div class="footer">
    <div class="sig"><div class="sig-line">Contractor Signature</div></div>
    <div class="sig"><div class="sig-line">Date Issued: ${new Date().toLocaleDateString()}</div></div>
  </div>
  ${_inApp ? '' : '<button class="print-btn" id="certPrintBtn">🖨️ Print Certificate</button>'}
</div>
${_inApp ? '' : `<script>document.getElementById('certPrintBtn').addEventListener('click',function(){window.print();});<\/script>`}
</body></html>`;

  if (_inApp) {
    if (window.NBDDocViewer) window.NBDDocViewer.open({ html, title: 'Warranty Certificate', filename: 'Warranty-Certificate.pdf' });
    else if (typeof showToast === 'function') showToast('Could not open the certificate. Reload the page and try again.', 'error');
    return;
  }
  const win = window.open('', '_blank');
  if (win) {
    win.document.write(html);
    win.document.close();
    if (typeof showToast === 'function') showToast('Warranty certificate generated', 'ok');
  } else {
    if (typeof showToast === 'function') showToast('Pop-up blocked — allow pop-ups to generate certificates', 'error');
  }
};

// ============================================
// CUSTOMER PDF EXPORT
// ============================================

window.exportCustomerPDF = async function() {
  if (!window._customerId) {
    _cbNotify('Customer data not loaded', 'error');
    return;
  }
  // The docgen cluster is lazy (ScriptLoader 'docgen'). Load-then-run: this
  // used to be a dead end telling the rep to refresh.
  if (!window.NBDDocGen || typeof window.NBDDocGen.generate !== 'function') {
    if (window.ScriptLoader && typeof window.ScriptLoader.loadBundle === 'function') {
      if (typeof showToast === 'function') showToast('Preparing document generator…', 'info');
      await window.ScriptLoader.loadBundle('docgen');
    }
  }
  if (!window.NBDDocGen || typeof window.NBDDocGen.generate !== 'function') {
    _cbNotify('Document generator not loaded — refresh and try again', 'error');
    return;
  }

  try {
    if (typeof showToast === 'function') showToast('Generating customer report…', 'info');

    // Pull the latest shop-wide profile so the letterhead reflects any
    // recent Settings edits. Best-effort — cached/default profile is
    // already in window._companyProfile if the network call fails.
    if (typeof window._loadCompanyProfile === 'function') {
      try { await window._loadCompanyProfile(); } catch (_) { /* ignore */ }
    }

    const lead = window._currentLead || {};

    const customer = {
      id: window._customerId,
      firstName: lead.firstName || '',
      lastName: lead.lastName || '',
      name: ((lead.firstName || '') + ' ' + (lead.lastName || '')).trim() || lead.name || 'Customer',
      address: lead.address || '',
      phone: lead.phone || '',
      email: lead.email || '',
      stage: _reportStageOk(lead.stage) ? lead.stage : '',
      createdAt: lead.createdAt || null
    };

    // The customer's copy (2026-12-26): no job type, damage type, insurer, claim
    // number or status, deductible, job value or crew. The customer page hides the same things
    // (functions/portal.js "No claim details, no internal notes").
    const project = {
      scheduledDate: lead.scheduledDate || '',
      scopeOfWork:   lead.scopeOfWork || ''
    };

    // Best-effort full-history gather. If any sub-query fails the section
    // just renders with whatever events did come back; the report still
    // ships rather than blocking on a partial Firestore outage.
    const timeline = await _gatherTimelineForReport(window._customerId, lead).catch(() => []);

    // Only what the customer signed, at the signed price, and never its notes.
    const estimates = _reportSignedEstimates(window._customerEstimates);

    const slug = ((lead.lastName || '') + '-' + (lead.firstName || ''))
      .replace(/^-+|-+$/g, '').replace(/[^A-Za-z0-9]+/g, '-') || 'Customer';
    const filename = `${slug}-Report-${new Date().toISOString().slice(0,10)}.pdf`;

    await window.NBDDocGen.generate('customer_report', {
      leadId: window._customerId,
      filename,
      customer,
      project,
      timeline,
      estimates
    });

  } catch (error) {
    console.error('Customer PDF export error:', error);
    _cbNotify('Failed to generate report — see console', 'error');
  }
};

// Call to Close Q11 (Jo, 2026-11-09): a task the server files from a call
// stores a generic title; the call text is in leads/{id}/task_call_text,
// which a viewer cannot read. Everyone else gets it laid back over the task
// (js/task-call-text.js, lazy). Takes and returns { id, data() } rows, so the
// two task reads below keep their shape; a viewer or any failure keeps the
// generic rows.
async function _overlayCallText(leadId, docs) {
  const rows = (docs || []).map(d => ({ id: d.id, leadId, ...(d.data() || {}) }));
  try {
    if (!rows.some(t => t.callText === true) || ((window._userClaims || {}).role || '') === 'viewer') return docs;
    if (!window.NBDTaskCallText && window.ScriptLoader) await window.ScriptLoader.load('js/task-call-text.js?v=1');
    if (!window.NBDTaskCallText) return docs;
    const full = await window.NBDTaskCallText.overlay(window, rows);
    return full.map((t, i) => (t === rows[i] ? docs[i] : { id: docs[i].id, data: () => { const { leadId: _l, id: _i, ...rest } = t; if ('leadId' in (docs[i].data() || {})) rest.leadId = _l; return rest; } }));
  } catch (_) { return docs; }
}

// Rebuild the activity timeline from source collections so the exported
// PDF isn't capped by what the on-screen timeline happened to render.
// Mirrors loadTimeline() above but returns a plain array instead of HTML.
//
// This paper is for the customer, so nothing the office wrote for itself goes
// on it (2026-12-22): no notes, no to-dos or appointments (their titles and
// notes are the rep's own words), and a call or text is a plain dated line
// without what was said. Nor (2026-12-26) the lead source, a claim or office
// stage, or an estimate the customer has not signed.
async function _gatherTimelineForReport(leadId, lead) {
  const timeline = [];

  if (lead && Array.isArray(lead.stageHistory)) {
    const _shCtx = { uid: (window.auth && window.auth.currentUser && window.auth.currentUser.uid) || null };
    lead.stageHistory.forEach(h => {
      if (!h || !_reportStageOk(h.to)) return;
      const r = _stageHistoryRow(h, _shCtx);   // CRM-001: `at` too; never "System"
      const to = window.stageLabel(h.to) || h.to;
      timeline.push({
        time: r.time || new Date(0),
        timeUnknown: !r.timeKnown,
        title: _reportStageOk(h.from) ? `Stage: ${window.stageLabel(h.from) || h.from} → ${to}` : `Stage: ${to}`,
        desc:  '',
        type:  'stage'
      });
    });
  }
  if (lead && lead.createdAt) {
    timeline.push({
      time: lead.createdAt?.toDate ? lead.createdAt.toDate() : new Date(lead.createdAt),
      title: 'Lead created',
      desc:  '',
      type:  'stage'
    });
  }

  const uid = window.auth?.currentUser?.uid || null;
  const getDocs    = window.getDocs;
  const query      = window.query;
  const collection = window.collection;
  const where      = window.where;
  if (!window.db || !uid || typeof getDocs !== 'function' || typeof query !== 'function' || typeof collection !== 'function' || typeof where !== 'function') {
    return _sortReportTimeline(timeline);
  }

  try {
    const estDocs = await _getEstimateDocsForLead(leadId);
    _reportSignedEstimates(estDocs.map(d => d.data())).forEach(e => {
      if (!e.createdAt) return;
      const created = e.createdAt?.toDate ? e.createdAt.toDate() : new Date(e.createdAt);
      timeline.push({
        time:  created,
        title: 'Estimate created',
        desc:  _reportEstimatePrice(e),
        type:  'document'
      });
    });
  } catch (_) { /* ignore */ }

  try {
    const snap = await getDocs(query(collection(window.db, 'photos'), ..._photoQueryScopes(leadId)));
    snap.docs.forEach(d => {
      const p = d.data();
      if (!p.uploadedAt) return;
      const up = p.uploadedAt?.toDate ? p.uploadedAt.toDate() : new Date(p.uploadedAt);
      timeline.push({
        time:  up,
        title: 'Photo uploaded',
        desc:  p.category || 'Property photo',
        type:  'photo'
      });
    });
  } catch (_) { /* ignore */ }

  try {
    const snap = await getDocs(query(collection(window.db, 'communications'), where('leadId', '==', leadId), where('userId', '==', uid)));
    const COMM_LABELS = { call: 'Called', email: 'Emailed', sms: 'Texted' };
    snap.docs.forEach(d => {
      const c = d.data();
      const t = c.type || 'call';
      const when = c.createdAt?.toDate ? c.createdAt.toDate() : (c.createdAt ? new Date(c.createdAt) : new Date());
      timeline.push({
        time:  when,
        title: `${COMM_LABELS[t] || 'Contacted'} ${c.direction === 'inbound' ? 'from' : ''} customer`,
        desc:  '',
        type:  'communication'
      });
    });
  } catch (_) { /* ignore */ }

  // Phone calls + texts filed by the Call Center (same source as loadTimeline).
  try {
    const CT = window.NBDCallTimeline;
    if (CT) {
      const snap = await CT.activityDocs(window, window.db, leadId);
      snap.docs.forEach(d => {
        const row = CT.fromActivity(d.id, d.data());
        // Calls and texts only: voice memos, visit recordings and the away
        // hand-back line are the office's own notes.
        if (row && (row.kind === 'call' || row.kind === 'text')) timeline.push({ time: row.time, title: row.kind === 'text' ? 'Texts' : 'Phone call', desc: '', type: row.type });
      });
    }
  } catch (_) { /* ignore */ }

  return _sortReportTimeline(timeline);
}

// The stages the Customer Report may name. Claim, deductible, financing,
// collections and lost stages, and a company's own custom ones, are the
// office's: a stage that is not listed here never prints.
const _REPORT_STAGES = new Set(('new contacted inspected estimate_submitted estimate_sent_cash service_quoted service_approved '
  + 'contract_signed job_created permit_pulled materials_ordered materials_delivered crew_scheduled install_in_progress '
  + 'install_complete final_photos invoiced final_payment closed warranty_scheduled warranty_repaired').split(' '));
function _reportStageOk(k) {
  return _REPORT_STAGES.has(String(k || '').trim().toLowerCase().replace(/\s+/g, '_'));
}

// The estimates the customer signed, as the report prints them: name, day and
// the price as signed (a later edit is not what they signed). Same signed rule
// as functions/portal-after-signing.js estimateIsSigned. Notes, cost lines and
// every unsigned estimate stay behind.
function _reportSignedEstimates(list) {
  const R = window.NBDCustomerEstimateRows || {};
  return (Array.isArray(list) ? list : [])
    .filter((e) => e && e.deleted !== true
      && (e.signatureStatus === 'signed' || Number(e.signedPrice && e.signedPrice.totalCents) > 0))
    .map((e) => {
      const cents = typeof R.signedTotalCents === 'function' ? R.signedTotalCents(e) : Number(e.signedPrice && e.signedPrice.totalCents);
      const price = cents > 0 ? cents / 100 : [e.grandTotal, e.total, e.amount].find((v) => v != null && v !== '');
      return { title: e.title || e.name || '', createdAt: e.createdAt || null, grandTotal: price };
    });
}

// An estimate's price, whichever shape saved it (V2 grandTotal, Classic total
// or amount); 'Draft' only when it has none.
function _reportEstimatePrice(e) {
  const rows = window.NBDCustomerEstimateRows || {};
  const v = typeof rows.estimateValue === 'function' ? rows.estimateValue(e)
    : Number(e.grandTotal != null ? e.grandTotal : e.total != null ? e.total : e.amount) || 0;
  if (!(v > 0)) return 'Draft';
  return '$' + v.toLocaleString('en-US', { minimumFractionDigits: Math.round(v * 100) % 100 ? 2 : 0, maximumFractionDigits: 2 });
}

// Newest first; a stage entry with no recorded time sorts last and goes to the
// report with no time (it prints a dash), never 1969 or "now" (CRM-001).
function _sortReportTimeline(timeline) {
  return timeline.sort((a, b) => b.time - a.time).map((t) => (t.timeUnknown ? Object.assign({}, t, { time: null }) : t));
}



// ============================================
// PHOTO REPORT GENERATOR
// ============================================


// Document upload
// The upload queue, openDocUploadModal / closeDocUploadModal and the
// #docDropZone wiring live in customer-photo-report-generator.js. A second
// copy here put a second click / drop / change listener on the drop zone, so
// one drop queued the files twice; removed (CRM audit 2026-11-06, CU-F14).



// NOTE: Duplicate NOTES / ESTIMATE definitions were removed here (audit C1 fix).
// Canonical definitions live earlier in this file:
//   - openNotesModal/closeNotesModal/saveNote: lines ~1748-1793
//   - openEstimateModal (creation form): line ~1855
//   - viewEstimate(estimateId) (detail viewer): line ~2971
//   - getTimeAgo: line ~1840

// Expose module-scope functions to window for cross-script access
window.loadTimeline = loadTimeline;
window.loadEstimates = loadEstimates;

// NBD-0308 (2026-12-15): a stage move closes the stage it left's open tasks
// (stage-checklist.js). Re-read the timeline so the closed ones stop showing
// as overdue without a page refresh.
document.addEventListener('nbd:stage-tasks-closed', (e) => {
  const id = e && e.detail && e.detail.leadId;
  if (!id || id !== window._customerId) return;
  try { loadTimeline(id, window._leadDoc); } catch (_) {}
});

// ── TIMELINE FILTER & COLLAPSE ──
window._tlCollapsed = true;
window._tlActiveFilter = 'all';

window.filterTimeline = function(filter, pill) {
  window._tlActiveFilter = filter;
  document.querySelectorAll('#tlFilters .tl-pill').forEach(function(p) { p.classList.remove('active'); });
  if (pill) pill.classList.add('active');

  var items = document.querySelectorAll('#timelineList .timeline-item');
  items.forEach(function(el) {
    if (filter === 'all' || el.getAttribute('data-type') === filter) {
      el.classList.remove('tl-hidden');
    } else {
      el.classList.add('tl-hidden');
    }
  });

  // A filter that matches nothing said nothing (J-006 SWP-015): blank space
  // under a highlighted pill. Say so, and clear it on the next filter.
  var list = document.getElementById('timelineList');
  var empty = document.getElementById('tlFilterEmpty');
  var anyShown = Array.prototype.some.call(items, function(el) { return !el.classList.contains('tl-hidden'); });
  if (list && items.length && !anyShown) {
    if (!empty) {
      empty = document.createElement('div');
      empty.id = 'tlFilterEmpty';
      empty.className = 'empty';
      list.appendChild(empty);
    }
    var label = pill ? String(pill.textContent || '').trim() : '';
    empty.textContent = label ? 'Nothing under ' + label + ' yet.' : 'Nothing here yet.';
    empty.hidden = false;
  } else if (empty) {
    empty.hidden = true;
  }

  // Re-apply collapse after filtering
  applyTimelineCollapse();
};

window.toggleTimelineCollapse = function() {
  window._tlCollapsed = !window._tlCollapsed;
  applyTimelineCollapse();
};

window.applyTimelineCollapse = function() {
  var items = document.querySelectorAll('#timelineList .timeline-item:not(.tl-hidden)');
  var showAllBtn = document.getElementById('tlShowAll');
  var totalVisible = items.length;

  if (window._tlCollapsed && totalVisible > 5) {
    items.forEach(function(el, i) {
      el.style.display = i < 5 ? '' : 'none';
    });
    showAllBtn.style.display = 'block';
    showAllBtn.querySelector('button').textContent = 'Show all ' + totalVisible + ' items';
  } else {
    items.forEach(function(el) {
      el.style.display = '';
    });
    if (totalVisible > 5) {
      showAllBtn.style.display = 'block';
      showAllBtn.querySelector('button').textContent = 'Collapse timeline';
    } else {
      showAllBtn.style.display = 'none';
    }
  }
};

// ── Globals Tranche 3 T3-C (2026-09-18) ──────────────────────────────
// customer-bootstrap.module.js → customer-tasks-ui.js edge. This page has
// no dashboard-bootstrap.module.js, so this is the first use of
// __NBD_CALL_REGISTRY on customer.html — same pattern as the
// dashboard-bootstrap.module.js edges (see globals-tranche3-plan.md), just
// a fresh registry object rather than a shared one. _nbdTsToDate registers
// itself inline near its own definition above instead of here — it's
// declared inside a render function, not at module top level, so it isn't
// in scope at this point in the file.
//
// _bookingAsk/_bookingCustomerName/_bookingUrl/_currentStage were also
// census candidates for this edge but are shared DATA (strings set on one
// event, read on another), not callables — they can't go through a call
// registry the way a function can, so they stay on window, same reasoning
// as dashboard-bootstrap.module.js's window._reports (see the plan doc's
// 2026-09-18 update).
window.__NBD_CALL_REGISTRY = window.__NBD_CALL_REGISTRY || Object.create(null);
Object.assign(window.__NBD_CALL_REGISTRY, {
  _fetchPhotosRaw: _fetchPhotosRaw,
  loadPhotos: loadPhotos,
  setLightboxSource: setLightboxSource,
  // customer-quick-action-bar.js's Comm Log tap listener (T3-C, 2026-09-18).
  logCommunication: logCommunication,
  // warranty-claim.js reads the claim "Reason" list from here. Only the
  // dashboard registered it, so filing a claim from this page offered just its
  // one-item fallback, "Workmanship" — never Material Defect, Manufacturer
  // Claim or Goodwill (CRM sweep R14, 2026-09-28).
  subTypeOptionsFor: _subTypeOptionsFor,
});

// ═══════════════════════════════════════════════════════════════
// EMAIL UNSUBSCRIBE — badge + rep "Mark unsubscribed" (2026-09-22)
// ═══════════════════════════════════════════════════════════════
// email_suppressions/{tenantKey}__{sha256(lowercased email)} is the tenant's
// unsubscribe register (functions/email-suppression.js). Tenant key =
// claims.companyId || uid — the same key sendEmail and the unsubscribe link
// file under. firestore.rules lets a tenant member GET its own tenant's docs;
// a missing doc reads as "not unsubscribed". Everything here is advisory: the
// server is what refuses the send.
// "Docs to review" (2026-10-13): the stage-triggered email drafts the server
// queues under leads/{id}/doc_drafts. Lazy — no boot <script> tag; the file is
// loaded once, here, after the lead renders. Viewers never see the queue.
function _kickDocDrafts(lead, leadId) {
  try {
    const role = (window._userClaims && window._userClaims.role) || '';
    if (role === 'viewer' || role === 'member') return;
    const SL = window.ScriptLoader;
    if (!SL || typeof SL.load !== 'function') return;
    Promise.resolve(SL.load('js/doc-drafts-ui.js?v=3')).then(() => {
      if (window.NBDDocDrafts && typeof window.NBDDocDrafts.render === 'function') return window.NBDDocDrafts.render(leadId, lead);
    }).catch(() => {});
  } catch (_) { /* the queue is an extra; the customer page never waits on it */ }
}
let _emailUnsubSeq = 0;
async function _sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
}
async function _emailUnsubTenantKey() {
  const u = auth.currentUser;
  if (!u) return '';
  let claims = window._userClaims;
  if (!claims) {
    try { claims = (await u.getIdTokenResult()).claims || {}; } catch (_) { claims = {}; }
  }
  return String(claims.companyId || u.uid || '');
}
function _emailUnsubClear() {
  ['emailUnsubBadge', 'emailUnsubMarkBtn'].forEach((i) => { const el = document.getElementById(i); if (el) el.remove(); });
}
async function _renderEmailUnsubState(lead, leadId) {
  const seq = ++_emailUnsubSeq;
  _emailUnsubClear();
  const host = document.getElementById('customerEmail');
  const email = String((lead && lead.email) || '').trim().toLowerCase();
  if (!host || !email || !(window.crypto && crypto.subtle)) return;
  let suppressed = false;
  try {
    const tenant = await _emailUnsubTenantKey();
    if (!tenant) return;
    const snap = await getDoc(doc(db, 'email_suppressions', tenant + '__' + await _sha256Hex(email)));
    suppressed = snap.exists();
  } catch (e) {
    console.warn('[customer] email unsubscribe lookup failed:', e && e.message);
    return;
  }
  if (seq !== _emailUnsubSeq) return; // a newer render (lead edited) owns the slot
  _emailUnsubClear();
  if (suppressed) {
    const b = document.createElement('span');
    b.id = 'emailUnsubBadge';
    b.textContent = 'Unsubscribed from email';
    b.title = 'This person unsubscribed from marketing and follow-up email. Estimates, invoices, receipts, contracts and appointment confirmations still send.';
    Object.assign(b.style, {
      marginLeft: '8px', padding: '1px 8px', borderRadius: '999px', fontSize: '11px', fontWeight: '600',
      background: 'rgba(220,38,38,.12)', color: '#b91c1c', border: '1px solid rgba(220,38,38,.35)', whiteSpace: 'nowrap',
    });
    host.insertAdjacentElement('afterend', b);
    return;
  }
  const role = (window._userClaims && window._userClaims.role) || '';
  if (role === 'viewer' || role === 'member') return;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.id = 'emailUnsubMarkBtn';
  btn.textContent = 'Mark unsubscribed';
  btn.title = 'They asked not to get marketing email. Stops follow-ups and marketing; transactional email still sends.';
  Object.assign(btn.style, {
    marginLeft: '8px', padding: '0 6px', fontSize: '11px', background: 'none', border: 'none',
    color: 'var(--m, #6b7280)', textDecoration: 'underline', cursor: 'pointer',
  });
  btn.addEventListener('click', async () => {
    // nbdConfirm, not confirm(): standalone-compat.js makes a native confirm()
    // silently answer true in PWA mode (tests/pwa-confirm-guard.test.js).
    const ask = window.nbdConfirm || ((m) => Promise.resolve(window.confirm(m)));
    if (!(await ask('Mark ' + email + ' as unsubscribed from marketing and follow-up email for your company? This can\'t be undone from the CRM.'))) return;
    btn.disabled = true;
    try {
      if (!window._functions || !window._httpsCallable) {
        const mod = await import('/assets/vendor/firebase/10.12.2/firebase-functions.js');
        window._functions = mod.getFunctions();
        window._httpsCallable = mod.httpsCallable;
      }
      await window._httpsCallable(window._functions, 'markEmailUnsubscribed')({ leadId });
      if (typeof window.showToast === 'function') window.showToast('Marked unsubscribed from email', 'success');
      _renderEmailUnsubState(lead, leadId);
    } catch (e) {
      btn.disabled = false;
      if (typeof window.showToast === 'function') window.showToast('Could not mark unsubscribed: ' + ((e && e.message) || 'try again'), 'error');
    }
  });
  host.insertAdjacentElement('afterend', btn);
}

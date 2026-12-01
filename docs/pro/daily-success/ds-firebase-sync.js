// NBD Pro — Daily Success Firebase Sync v2.0
// Loaded at the bottom of pro/daily-success/index.html, after
// js/ds-sync-logic.js (the pure merge/chunk/settings rules — window.NBDDsSync).
//
// v2 (2026-09-29, tracker revamp Phase 0): deletes stick (tombstones), the
// newer copy of a page wins instead of the cloud always winning, only changed
// pages are pushed and in batches of ≤400 (one 500-write batch used to hold
// EVERY page, so sync died at ~16 months of pages), and the settings +
// goal targets survive sign-out on userSettings/{uid}. Why each rule is what
// it is lives in js/ds-sync-logic.js.

import { initializeApp, getApps } from '/assets/vendor/firebase/10.12.2/firebase-app.js';
import { getAuth, onAuthStateChanged } from '/assets/vendor/firebase/10.12.2/firebase-auth.js';
import {
  getFirestore, doc, getDocFromServer, setDoc, getDocsFromServer,
  collection, writeBatch, serverTimestamp
} from '/assets/vendor/firebase/10.12.2/firebase-firestore.js';
import { query, where } from '/assets/vendor/firebase/10.12.2/firebase-firestore.js';   // the workouts changed since the last pull (2026-11-29)
import { connectEmulatorsIfLocal } from '/pro/js/nbd-emulator-connect.js';

const FIREBASE_CONFIG = {
  apiKey: "AIzaSyDTrotINzl2YjdGbH25BpC-FPv8i_fXNvg",
  authDomain: "nobigdeal-pro.firebaseapp.com",
  projectId: "nobigdeal-pro",
  storageBucket: "nobigdeal-pro.firebasestorage.app",
  messagingSenderId: "717435841570",
  appId: "1:717435841570:web:c2338e11052c96fde02e7b"
};

const fbApp = getApps().length ? getApps()[0] : initializeApp(FIREBASE_CONFIG);
const auth  = getAuth(fbApp);
const db    = getFirestore(fbApp);
// Localhost only (no-op in prod): this module can win the race against
// nbd-auth.js and must never send an emulator session's reads to production.
await connectEmulatorsIfLocal({ auth, db });

const STORE = 'nbd_dsp_v1';
const TOMB  = 'nbd_dsp_tomb';
const RESTORED = 'nbd_dsp_restored';   // ids restored from Undo / Recently deleted until a push has told the cloud (app.js restoreDeleted)
// localStorage key ↔ userSettings field. `<key>_at` is the local stamp
// (app.js dsSettingsChanged); `<field>At` is the cloud one.
const SETTINGS = [
  { key: 'nbd_user_config', field: 'dsConfig' },
  { key: 'nbd_gt',          field: 'dsGoalTargets' },
  { key: 'nbd_ds_coach',    field: 'dsCoach' },        // Workout Coach: rotation / freshness / equipment
  { key: 'nbd_ds_coach_notes', field: 'dsCoachNotes' }, // Workout Coach: per-lift notes ("last time: ...")
  { key: 'nbd_ds_food',     field: 'dsFood' },         // Food card: favorites + protein / calorie targets
  { key: 'nbd_ds_reviews',  field: 'dsReviews' },      // Sunday review: weekly records + goal weight
  { key: 'nbd_ds_snapshot', field: 'dsSnapshot' },     // what the personal bots read (review-ui publish)
  { key: 'nbd_ds_eod',      field: 'dsEod' },          // end-of-day review: one short note per date
  { key: 'nbd_ds_money',    field: 'dsMoney' },        // money tab: paycheck plan (nicknames + amounts only)
  { key: 'nbd_ds_look',     field: 'dsLook' },         // theme + accent ids (js/look-sync.js), so an install with its own storage wears the same look
  { key: 'nbd_wk_look',     field: 'dsWkLook' },       // the Workout app's own theme id, '' = same as Daily Success (js/look-sync.js)
  // Device-only until 2026-11-14 (audit #2): a lost phone, or another account signing in on it, took these with it.
  // firstMerge: how to combine this device's never-synced copy with the cloud's on the first sync (ds-sync-logic mergeFirstSync).
  { key: 'nbd_ds_measurements',   field: 'dsMeasurements',  firstMerge: 'dateSite' }, // body measurements (mm, one per site per day)
  { key: 'nbd_ds_coach_routines', field: 'dsCoachRoutines', firstMerge: 'id' },       // Workout Coach saved routines
  { key: 'nbd_ds_coach_custom',   field: 'dsCoachCustom',   firstMerge: 'id' },       // Workout Coach custom lifts
  { key: 'nbd_ds_coach_ready',    field: 'dsCoachReady',    firstMerge: 'map' },      // morning check-ins (sleep / soreness / energy)
  // 2026-11-29 join (PLAN lane): goals-ui.js leaves the copy it first takes from old day pages unstamped, so on a first sync the
  // cloud's copy wins over it; imported weigh-ins (weight-import-ui.js) are a { day: lbs } map, merged by day on the first sync.
  { key: 'nbd_ds_goals',   field: 'dsGoals' },                         // persistent goals: Big 3 per month, 90-day vision, why, reviews
  { key: 'nbd_ds_weights', field: 'dsWeights', firstMerge: 'map' },    // imported weigh-ins
];
const WKEY = 'nbd_ds_workouts'; // Workout Coach sessions (users/{uid}/ds_workouts)

let _uid = null, _syncTimer = null, _badge = null;
// Who is signed in, for the progress-photo gate (js/measurements-ui.js). Separate from _uid so it can say "nobody".
let _acct = null;
window.NBDDsAuth = { uid: () => _acct };
const announceAccount = () => { try { window.dispatchEvent(new CustomEvent('nbd-ds-account')); } catch (_) { /* best-effort */ } };
// The account switch could not be purged here: A's body photos must not stay readable for B.
const dropPhotosDb = () => { try { if (window.indexedDB) window.indexedDB.deleteDatabase('nbd_ds_photos'); } catch (_) { /* best-effort */ } };
let _pushing = null;              // the in-flight push, so two never overlap
const _ledger = new Map();        // page id → mt the cloud last held
let _pulled = false;              // a pull has filled _ledger for this account: until then a save is not pushed (pushSaved)
let _paused = false;              // another account's pages could not be cleared from this phone: nothing is sent this session (onAuth)
let _authRuns = 0;                // a sign-in pull + merge is running: it will send what a save left waiting
const _seen = new Map();          // page id → the cloud's copy as this device last pulled or pushed it: what a push is measured against
// Only what this device holds that the cloud copy does not (ds-sync-logic.js pushPatch). set(merge) leaves the rest of the cloud page
// alone, so this device's older copy of a field never goes over another device's newer one. A page the cloud has never had, or an
// older ds-sync-logic.js still in this phone's cache, sends the whole page as before.
const whatToSend = (p) => (L().pushPatch && _seen.has(String(p.id)) ? L().pushPatch(p, _seen.get(String(p.id))) : p);
const DEBOUNCE = 2000;
// A cloud write that never answers (a dead connection the phone still calls online) used to hold the push forever: every later save
// waited behind it and the chip sat on SYNCING. After this long it counts as failed and the usual retry takes over. Offline is
// different: Firestore has the write queued and it lands when the network returns, so it keeps waiting (the chip already says OFFLINE).
const PUSH_TIMEOUT = 20000;
// `docs`: how many documents the write carries. A first backup of hundreds of pages on a weak signal is slow, not stuck, and calling
// it failed would only send it all again: each document adds 0.3 s to the limit (a day's save is one or two documents: about 20 s).
function answered(write, docs) {
  const ms = PUSH_TIMEOUT + (Number(docs) || 0) * 300;
  let t;
  const late = new Promise((_, no) => {
    const tick = () => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) { t = setTimeout(tick, ms); return; }
      const e = new Error('cloud write timed out'); e.code = 'timeout'; no(e);
    };
    t = setTimeout(tick, ms);
  });
  return Promise.race([write, late]).finally(() => clearTimeout(t));
}
const L = () => window.NBDDsSync;

function injectBadge() {
  if (document.getElementById('ds-sync-badge')) return;
  const b = document.createElement('div');
  b.id = 'ds-sync-badge';
  b.className = 'ds-sync-badge';   // placed by index.html's .ds-sync-badge rule (below the header, past the notch inset)
  document.body.appendChild(b);
  _badge = b;
}

// One hide timer, cleared on every call: a stale "Saving..." timer used to hide a
// "Sync failed" pill 0.1-0.4 s after it appeared. Errors stay up longer than
// success messages so a failed save is actually seen.
const BADGE_MS = 2400, BADGE_ERR_MS = 7000;
let _badgeTimer = null;
let _quiet = false;   // an automatic retry is running: the chip shows it, the pill stays out of the way
function showBadge(text, color, ms) {
  if (!_badge || _quiet) return;
  _badge.textContent = text;
  _badge.style.color = color || 'var(--ac-text,#E4783F)';
  _badge.style.opacity = '1';
  clearTimeout(_badgeTimer);
  _badgeTimer = setTimeout(() => { _badge.style.opacity = '0'; }, ms || BADGE_MS);
}
const showError = (text) => { showBadge(text, null, BADGE_ERR_MS); chipFailed(); };

// ── the one sync chip (audit M9) ──────────────────────────────────────────
// js/sync-chip-ui.js draws the persistent state into #sdot from these events: { cloud, signedIn, at }. The pill above stays as the
// short confirmation. A failure is retried with backoff (sync-chip-logic.js), at once when the network comes back, or by a tap on the chip.
let _pullOwed = false;   // a merge was deferred while a field had focus: the retry must pull again
let _cloud = 'idle', _synced = false, _user = null, _attempt = 0, _retryT = null;
const emit = (cloud, extra) => {
  _cloud = cloud;
  try {
    if (typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') window.dispatchEvent(new CustomEvent('nbd-ds-sync', { detail: Object.assign({ cloud, signedIn: !!_uid }, extra || {}) }));
  } catch (_) { /* the chip is best-effort */ }
};
// A merge that is waiting for a field to be let go keeps its retry: a save's own push ending here used to cancel it. That wait has
// its own timer now (retryWhenIdle, below), so clearing _retryT here no longer touches it, and nothing is re-read while the field
// still has focus (join 2026-11-29: the SYNC lane's re-arm here and the coach lane's own timer fixed the same bug; one is kept).
const chipOk = () => { _attempt = 0; clearTimeout(_retryT); emit('synced', { at: Date.now() }); };
function chipFailed() {
  emit('failed');
  clearTimeout(_retryT);
  if (!_uid) return;
  const C = window.NBDSyncChip;
  _retryT = setTimeout(retrySync, C && C.backoffMs ? C.backoffMs(++_attempt) : 5000);
}
// Not through showError/showBadge: a retry that fails again must not flash the pill every few seconds.
let _retrying = false;   // one retry at a time: a tap, the backoff timer and the online event can all land together
async function retrySync() {
  if (_retrying) return;
  clearTimeout(_retryT);
  if (!_uid) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) { emit('failed'); return; }
  _retrying = true;
  try {
    // Not synced yet, or a merge was put off while Jo typed (a re-pull on return): run the whole pull + merge again, not just a push.
    if (!_synced || _pullOwed) { _quiet = true; try { await onAuth(_user); } finally { _quiet = false; } return; }
    emit('syncing');
    try {
      const sent = drawsPages() ? await pushToFirestore(readJson(STORE, [])) : true;   // no day pages here: nothing of theirs to send
      if (sent === false) { chipFailed(); return; }
      await pushSettingsOrThrow();
      await syncWorkouts();   // also sends a finished workout whose first push failed
      chipOk();
    } catch (e) { console.warn('[ds-sync] retry failed', e && e.code); chipFailed(); }
  } finally { _retrying = false; }
}
if (typeof window.addEventListener === 'function') {
  // Also when not synced yet, whatever the chip says: opened with no signal, the pull that failed is what still has to run.
  window.addEventListener('online', () => { if (_uid && !_paused && !_authRuns && (_cloud === 'failed' || !_synced)) retrySync(); });
}

// A field has focus, or app.js holds edits it has not collected yet (its 800 ms window). `dirty` is app.js's global.
function editingNow() {
  try {
    if (typeof dirty !== 'undefined' && dirty) return true;   // eslint-disable-line no-undef
    const a = typeof document !== 'undefined' ? document.activeElement : null;
    return !!(a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT' || a.isContentEditable));
  } catch (_) { return false; }
}

// Does this page draw day pages? Daily Success does (app.js loadPages / dsRefreshView). The standalone Workout app does not: a page
// merge there only rewrites a storage key nothing on screen reads, so it has no reason to wait for a field to lose focus (and the
// fields there are the logger's weight / reps boxes, in focus for much of a workout).
const drawsPages = () => typeof window.loadPages === 'function' || typeof window.dsRefreshView === 'function';

// A merge put off because a field had focus is tried again once the field is let go. The wait is a local check, not a pull: the old
// retry re-read the settings doc and every day page every 3 s for as long as the keyboard stayed up. Each further put-off also
// waits longer (3 s, 6 s, 12 s ... 60 s), so typing that keeps starting again cannot become a read loop either.
// The wait has its OWN timer. It used to share _retryT, which chipOk() clears: the field has focus because Joe is typing, typing
// saves, the save's push ends in chipOk(), and that cancelled the wait with the merge still owed (it then only arrived on the
// next return to the app). Only a pull that really merges, or signing out, ends the wait.
let _deferN = 0, _idleT = null;
function retryWhenIdle() {
  clearTimeout(_idleT);
  const wait = () => {
    if (!_pullOwed || !_uid) return;
    if (editingNow() || _retrying) { _idleT = setTimeout(wait, 3000); return; }   // _retrying: a push is in flight, it would swallow this retry
    retrySync();
  };
  _idleT = setTimeout(wait, Math.min(60000, 3000 * Math.pow(2, _deferN++)));
}

const readJson = (k, fallback) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? fallback : v; } catch (_) { return fallback; } };

// The floors a win day is counted from: the same list and keys as the Dash (app.js getFloors / renderDash: floormet-<id>, 67%).
// The old list (l-sleep, l-workout, ...) named keys no page ever had, so the cloud win streak was always 0 (audit 2026-11-14 #6).
function floorIds() {
  try { if (typeof window.getFloors === 'function') { const f = window.getFloors(); if (Array.isArray(f) && f.length) return f.map((x) => String(x.id)); } } catch (_) { /* fall through to the stored config */ }
  const cfg = readJson('nbd_user_config', null);
  if (cfg && Array.isArray(cfg.floors) && cfg.floors.length) return cfg.floors.map((x) => String(x.id));
  return ['qs1', 'qs2', 'qs3', 'qs4', 'qs5'];   // app.js getDefaultFloors
}

function computeStreaks(pages) {
  let runD = 0, runW = 0, runWin = 0, maxD = 0, maxW = 0, maxWin = 0;
  let totalDoors = 0, totalCloses = 0, totalRevenue = 0;
  const sorted = [...pages].sort((a, b) => a.dk > b.dk ? 1 : -1);
  const floors = floorIds();
  for (const p of sorted) {
    const d = p.data || {}, kpi = p.kpi || {};
    const doors = kpi.doors || 0;
    const pct = floors.length ? floors.filter(f => d['floormet-' + f] === '1').length / floors.length : 0;
    runD = doors >= 60 ? runD + 1 : 0;
    runW = d['habit-1-0'] === '1' ? runW + 1 : 0;
    runWin = pct >= 0.67 ? runWin + 1 : 0;
    if (runD > maxD) maxD = runD;
    if (runW > maxW) maxW = runW;
    if (runWin > maxWin) maxWin = runWin;
    totalDoors += doors;
    totalCloses += kpi.closes || 0;
    totalRevenue += parseFloat(d['s-revenue'] || 0) || 0;
  }
  return { runD, runW, runWin, maxD, maxW, maxWin, totalDoors, totalCloses, totalRevenue };
}

// Push the pages the cloud hasn't seen at their current `mt`, the pending
// tombstones, and the streaks doc — chunked, so no batch passes 400 writes.
let _streaksSent = '';   // the streaks this page last wrote (uid + numbers)
async function pushToFirestore(pages) {
  if (!_uid || !L()) return false;   // nothing was sent: the caller must not report synced
  while (_pushing) { try { await _pushing; } catch (_) {} }   // while, not if: two callers waiting on the same push used to start together when it ended
  _pushing = (async () => {
    const changed = L().changedSince(pages, _ledger);
    const tomb = readJson(TOMB, []).map(String);
    const writes = changed.map(p => ({
      ref: doc(db, 'users', _uid, 'ds_pages', String(p.id)),
      // deleted:false so a page Jo restored from Undo / Recently deleted (flow batch 3) clears the soft-delete the cloud may already hold
      data: { ...whatToSend(p), deleted: false, _uid, _updatedAt: serverTimestamp() }, merge: true,
    }));
    // Soft delete: the doc stays (nothing is ever hard-deleted from here), it
    // just says so, and every device's merge drops it.
    for (const id of tomb) {
      writes.push({ ref: doc(db, 'users', _uid, 'ds_pages', id),
        data: { id, deleted: true, deletedAt: serverTimestamp(), _uid }, merge: true });
    }
    // NO leaderboard/{uid} write here. firestore.rules deliberately sets
    // `allow write: if false` on /leaderboard (client-inflatable stats must
    // come from an admin-SDK aggregator) — and because a writeBatch commits
    // atomically, the old leaderboard set() in the batch made EVERY signed-in
    // sync fail wholesale ("Sync failed" badge, cloud copy never written).
    // The streaks doc is the authoritative owner-side source a future Cloud
    // Function aggregator can fan into /leaderboard.
    // Written only when the numbers changed since this page last sent them (2026-11-29): it was rewritten on every sync.
    const streaks = computeStreaks(pages), streaksKey = _uid + '|' + JSON.stringify(streaks);
    if (streaksKey !== _streaksSent) writes.push({ ref: doc(db, 'users', _uid, 'ds_meta', 'streaks'),
      data: { ...streaks, _updatedAt: serverTimestamp() }, merge: false });

    for (const group of L().chunk(writes, L().CHUNK)) {
      const batch = writeBatch(db);
      for (const w of group) {
        if (w.merge) batch.set(w.ref, w.data, { merge: true });
        else batch.set(w.ref, w.data);
      }
      await answered(batch.commit(), group.length);
    }
    for (const p of changed) _ledger.set(String(p.id), L().mtOf(p));
    for (const p of changed) { const k = String(p.id), s = _seen.get(k); _seen.set(k, s && L().mergePage ? L().mergePage(p, s).page : p); }   // what the cloud holds now
    _streaksSent = streaksKey;
    if (changed.length) {
      const pushed = changed.map(p => String(p.id));
      const rest = readJson(RESTORED, []).map(String).filter(id => !pushed.includes(id));
      if (rest.length) localStorage.setItem(RESTORED, JSON.stringify(rest)); else localStorage.removeItem(RESTORED);
    }
    if (tomb.length) {
      // Keep any tombstone added while this push was in flight.
      const left = readJson(TOMB, []).map(String).filter(id => !tomb.includes(id));
      if (left.length) localStorage.setItem(TOMB, JSON.stringify(left)); else localStorage.removeItem(TOMB);
      for (const id of tomb) { _ledger.delete(id); _seen.delete(id); }
    }
  })();
  try { await _pushing; showBadge('Synced', '#2ECC8A'); return true; }
  finally { _pushing = null; }
}

async function pullFromFirestore() {
  if (!_uid) return null;
  try {
    // From the SERVER (audit 2026-11-14 #4): offline, a plain getDocs resolves an EMPTY snapshot from the cache instead of failing,
    // and the merge below then queued every local page over the cloud (undoing other devices' deletes and newer edits on reconnect).
    // Offline this now fails: the chip says so and the 'online' retry pulls before it pushes.
    const snap = await getDocsFromServer(collection(db, 'users', _uid, 'ds_pages'));
    const pages = [];
    snap.forEach(d => { const data = d.data(); delete data._uid; delete data._updatedAt; delete data.deletedAt; pages.push(data); });
    return pages;
  } catch(e) { return null; }
}

// ── settings + goal targets (userSettings/{uid}) ──────────────────────────
function localSetting(s) {
  return { value: L().parseJson(localStorage.getItem(s.key)), at: Number(localStorage.getItem(s.key + '_at')) || 0 };
}

// Throws when the write fails (the sync paths report it); pushSettings below is the fire-and-forget form app.js calls.
async function pushSettingsOrThrow(fromSync) {
  if (!_uid || !L()) return;
  // Each field now replaces the cloud's whole (mergeFields below), so a device that has not compared its copies with the cloud for
  // this account yet (sign-in sync not run, or it failed) must not push: a stale list would wipe another device's newer entries.
  // A save made meanwhile keeps its newer stamp, and the sync (syncSettings, re-run by the retry until it succeeds) sends it then.
  if (!fromSync && _settingsFor !== _uid) return;
  const patch = {};
  for (const s of SETTINGS) {
    const loc = localSetting(s);
    // Never-stamped (written before it synced, or before 2026-11-14 for the device-only lists): wait for syncSettings to compare
    // it with the cloud copy and stamp it. Sent with a fresh stamp here, it would beat another device's newer copy unseen.
    if (loc.value == null || !loc.at) continue;
    patch[s.field] = loc.value;
    patch[s.field + 'At'] = loc.at;
  }
  if (!Object.keys(patch).length) return;
  // mergeFields, not merge (2026-12-01): merge:true deep-merges maps, so a key pruning dropped here (an old end-of-day date, a lift's
  // notes, a weekly review) stayed in the cloud for ever, the document only grew (1 MiB cap, shared by every field), and a first sync
  // on another device pulled the dropped entries back. mergeFields replaces each field sent whole and leaves the rest of the page alone.
  await answered(setDoc(doc(db, 'userSettings', _uid), patch, { mergeFields: Object.keys(patch) }));
}
// Resolves true when the settings reached the cloud (or there was nothing to send), false when the write failed; a failure also tells the chip.
async function pushSettings() {
  try { await pushSettingsOrThrow(); return true; }
  catch (e) { console.warn('[ds-sync] settings push failed', e && e.code); if (_uid) chipFailed(); return false; }
}

// Returns true when a cloud copy was restored into localStorage.
async function syncSettings() {
  let cloudDoc = {};
  // A failed read throws (it used to return false): onAuth marks the sync failed, so the chip never says synced over settings it could not read.
  const snap = await getDocFromServer(doc(db, 'userSettings', _uid));
  cloudDoc = snap.exists() ? (snap.data() || {}) : {};
  let restored = false, needPush = false;
  for (const s of SETTINGS) {
    const loc = localSetting(s);
    const cv = cloudDoc[s.field];
    const cloud = { value: cv && typeof cv === 'object' ? cv : null, at: Number(cloudDoc[s.field + 'At']) || 0 };
    let which = L().pickSettings(loc, cloud);
    // Never synced here and the cloud already has a copy: merge both instead of replacing this device's list.
    if (which === 'cloud' && s.firstMerge && loc.value != null && !loc.at) {
      localStorage.setItem(s.key, JSON.stringify(L().mergeFirstSync(s.firstMerge, loc.value, cloud.value)));
      localStorage.setItem(s.key + '_at', String(Date.now()));
      restored = true; needPush = true; continue;
    }
    if (which === 'cloud') {
      localStorage.setItem(s.key, JSON.stringify(cloud.value));
      localStorage.setItem(s.key + '_at', String(cloud.at || Date.now()));
      if (s.key === 'nbd_user_config') {
        try { localStorage.setItem('nbd_ds_config', JSON.stringify(L().widgetCfgFrom(cloud.value))); } catch (_) {}
      }
      restored = true;
    } else if (which === 'local' && JSON.stringify(loc.value) !== JSON.stringify(cloud.value)) {
      // Seen against the cloud now: a never-stamped local copy gets its stamp here, so the push below sends it.
      if (!loc.at) localStorage.setItem(s.key + '_at', String(Date.now()));
      needPush = true;
    }
  }
  if (needPush) await pushSettingsOrThrow(true);
  // The coach keeps its routines and custom lifts in memory: reload them after a restore (custom lifts join the library).
  if (restored) { try { window.dispatchEvent(new CustomEvent('nbd-ds-settings-restored')); } catch (_) { /* the next coach action reloads them */ } }
  return restored;
}

// ── Workout Coach sessions (users/{uid}/ds_workouts) ─────────────────────
// Same newer-mt-wins merge as the pages (NBDCoach.mergeSessions). A session
// finished offline lives in localStorage and is pushed on the next sync.
// Sync diet (2026-11-29): the first sync after a page load reads every workout; after that (a return to the app between sets) it
// reads only the ones written since the newest _updatedAt it has seen, and _wLedger (id -> the mt the cloud holds) decides what to
// push. The phone's history is rewritten only when the merge changed it.
let _wFor = null, _wMark = null, _wLedger = new Map();
const tsMs = (t) => (t && typeof t.toMillis === 'function' ? t.toMillis() : (typeof t === 'number' ? t : 0));
async function syncWorkouts() {
  if (!_uid || !window.NBDCoach || !L()) return;
  if (_wFor !== _uid) { _wFor = _uid; _wMark = null; _wLedger = new Map(); }
  const cloud = [];
  const since = _wMark;
  const col = collection(db, 'users', _uid, 'ds_workouts');
  // A failed read propagates (no silent skip): the chip must not say synced over a workout sync that did not happen.
  const snap = await getDocsFromServer(since ? query(col, where('_updatedAt', '>', since)) : col);   // server only, same reason as the pages pull
  if (!since) _wLedger = new Map();
  let mark = since;
  snap.forEach(d => { const x = d.data(); if (tsMs(x._updatedAt) > tsMs(mark)) mark = x._updatedAt; delete x._uid; delete x._updatedAt; cloud.push(x); });
  if (mark && tsMs(mark) > 0) _wMark = mark;
  for (const x of cloud) { const had = _wLedger.get(String(x.id)); if (had == null || (Number(x.mt) || 0) >= had) _wLedger.set(String(x.id), Number(x.mt) || 0); }
  let raw = null;
  try { raw = localStorage.getItem(WKEY); } catch (_) { raw = null; }
  const merged = window.NBDCoach.mergeSessions(L().parseJson(raw) || [], cloud);
  // A full / private-mode localStorage must not abort the cloud pushes below; the failure is rethrown at the end so the caller shows it.
  let cacheErr = null;
  const out = JSON.stringify(merged);
  if (out !== raw) { try { localStorage.setItem(WKEY, out); } catch (e) { cacheErr = e; } }
  const push = merged.filter(x => { const c = _wLedger.get(String(x.id)); return c == null || (Number(x.mt) || 0) > c; });
  for (const group of L().chunk(push, L().CHUNK)) {
    const batch = writeBatch(db);
    for (const x of group) batch.set(doc(db, 'users', _uid, 'ds_workouts', String(x.id)), { ...x, _uid, _updatedAt: serverTimestamp() }, { merge: true });
    await answered(batch.commit(), group.length);
    for (const x of group) _wLedger.set(String(x.id), Number(x.mt) || 0);
  }
  if (window.NBDCoachUI && typeof window.NBDCoachUI.refresh === 'function') window.NBDCoachUI.refresh();
  if (cacheErr) throw cacheErr;
}

async function pushWorkout(session) {
  if (!_uid || !session || !session.id) return false;
  try {
    await answered(setDoc(doc(db, 'users', _uid, 'ds_workouts', String(session.id)), { ...session, _uid, _updatedAt: serverTimestamp() }, { merge: true }));
    if (_wFor === _uid) _wLedger.set(String(session.id), Number(session.mt) || 0);
    return true;
  } catch (e) { console.warn('[ds-sync] workout push failed', e && e.code); chipFailed(); return false; }
}

window.NBDDsCloud = { pushSettings, pushWorkout, retry: retrySync };
// The coach offers its first-run setup only when the cloud is known to hold no coach settings for him (2026-11-29 review): known once
// onAuth has run, synced once syncSettings has read this account's settings from the server.
let _authSeen = false, _settingsFor = null;
window.NBDDsCloud.settingsState = () => ({ known: _authSeen, signedIn: !!_uid, synced: !!_uid && _settingsFor === _uid });

let _intercepted = false;
function installInterceptor() {
  if (_intercepted) return;
  const orig = window.savePages;
  if (!orig) { setTimeout(installInterceptor, 500); return; }
  _intercepted = true;
  window.savePages = function() {
    // savePages reports a full / blocked storage as false instead of throwing; the cloud push has nothing new to send then.
    const wrote = orig.apply(this, arguments);
    if (wrote === false) return wrote;
    if (!_uid || _paused) return wrote;   // paused: nothing will be sent, so the chip keeps saying paused
    clearTimeout(_syncTimer);
    showBadge('Saving...');
    emit('syncing');
    _syncTimer = setTimeout(pushSaved, DEBOUNCE);
    return wrote;
  };
}
// Send what the last save left waiting for its 2 s timer.
function pushSaved() {
  clearTimeout(_syncTimer); _syncTimer = null;
  // Nothing is known of the cloud until the first pull has answered: a push now would send EVERY page whole, over newer copies
  // from other devices (and, with the sync paused for an account switch, into the wrong account). That pull's own merge sends
  // this save; if the pull fails, the chip says so and the retry pulls before it sends.
  // The save's own 'syncing' must not stay up when no pull is running: say not synced and arm the retry (opened with no signal,
  // the first pull failed and its offline retry armed nothing, so 'syncing' here used to stand until a reload). Paused never
  // gets here: a save then starts no timer (installInterceptor).
  if (!_pulled) { if (!_paused && !_authRuns) chipFailed(); return; }
  pushToFirestore(readJson(STORE, [])).then((sent) => { if (sent === false) chipFailed(); else chipOk(); }).catch(() => showError('Sync failed'));
}
// Going to the background or closing (audit 2026-11-29 QW5). Tick a floor and switch apps: the phone freezes the page before the
// 2 s timer fires, so the cloud kept the old page until the next open and another device opened in between could win with it.
// The push now STARTS here. Whether it finishes before the phone freezes the page is not promised; the phone copy is already
// saved either way, and the next sync sends whatever did not get out.
function pushOnHide() {
  try { if (typeof window.flushDirty === 'function') window.flushDirty(); } catch (_) { /* app.js's own listener saves too */ }
  if (_uid && _syncTimer) pushSaved();
}
if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') pushOnHide(); });
if (typeof window.addEventListener === 'function') window.addEventListener('pagehide', pushOnHide);

injectBadge();

async function onAuth(user) {
  _authRuns++;
  _authSeen = true;
  try { return await authSync(user); } finally { _authRuns--; }
}
async function authSync(user) {
  _paused = false;
  if (!user) { _acct = null; _uid = null; _settingsFor = null; _user = null; clearTimeout(_retryT); clearTimeout(_idleT); _pullOwed = false; _deferN = 0; announceAccount(); showBadge('Offline mode'); emit('idle', { signedIn: false }); return; }
  if (!_user || _user.uid !== user.uid) { _synced = false; _pulled = false; }
  _user = user;
  _uid = user.uid;
  _acct = user.uid;
  announceAccount();
  installInterceptor();
  showBadge('Loading...');
  emit('syncing');
  try {
    if (!L()) { showError('Sync error'); return; }
    // Shared phone: another account was last signed in here (the dashboard records nbd_last_uid), so its local pages, workouts, food
    // log and money plan must not be merged into THIS account's cloud. The same purge the dashboard runs on an account switch.
    // This module can win the race against nbd-auth.js, so wait (up to ~3 s) for the purge to exist. If it never does, pause the sync rather
    // than merge the other account's data: the local copy is untouched and the next load retries.
    let lastUid = null;
    try { lastUid = localStorage.getItem('nbd_last_uid'); } catch (_) { /* unreadable: treated as no record */ }
    if (L().accountSwitched(lastUid, user.uid)) {
      const canPurge = () => !!(window.NBDAuth && typeof window.NBDAuth.purgeAccountStorage === 'function');
      for (let i = 0; i < 30 && !canPurge(); i++) await new Promise((r) => setTimeout(r, 100));
      if (!canPurge()) { dropPhotosDb(); _paused = true; showBadge('Sync paused'); emit('paused'); return; }
      try { await window.NBDAuth.purgeAccountStorage(); } catch (_) { dropPhotosDb(); _paused = true; showBadge('Sync paused'); emit('paused'); return; }   // a rejected purge pauses the sync: nbd_last_uid is not advanced
      try { if (typeof window.loadPages === 'function') window.loadPages(); } catch (_) { /* the purge already ran; the sync below repopulates */ }
    }
    try { localStorage.setItem('nbd_last_uid', user.uid); } catch (_) { /* best-effort */ }
    announceAccount();
    let settingsFailed = false, restored = false;
    try { restored = await syncSettings(); } catch (e) { settingsFailed = true; console.warn('[ds-sync] settings push failed', e && e.code); }
    if (!settingsFailed) _settingsFor = user.uid;
    // A page that draws no day pages (the Workout app) neither pulls nor pushes them, nor the streaks doc: one read per day page on
    // every return to the app, for pages it never shows. Daily Success syncs them when it is opened (2026-11-29).
    if (!drawsPages()) {
      let failed = settingsFailed;
      try { await syncWorkouts(); } catch (e) { failed = true; console.warn('[ds-sync] workout sync failed', e && e.code); }
      _lastPull = Date.now(); _pullOwed = false; _deferN = 0; clearTimeout(_idleT);
      if (failed) showError('Sync error'); else { _synced = true; showBadge('Synced', '#2ECC8A'); chipOk(); }
      return;
    }
    const cloud = await pullFromFirestore();
    if (cloud === null) { showError('Sync error'); return; }
    _ledger.clear();
    for (const cp of cloud) if (!cp.deleted) _ledger.set(String(cp.id), L().mtOf(cp));
    _pulled = true;
    _seen.clear();
    for (const cp of cloud) if (!cp.deleted) _seen.set(String(cp.id), cp);
    const local = readJson(STORE, []);
    const merged = L().mergePages(local, cloud, readJson(TOMB, []), readJson(RESTORED, []));
    // A field this device typed can stand on a page whose mt the cloud already holds (the other device's clock runs ahead): the
    // ledger alone would call that page sent. Forget it for these pages, so the push below sends what the cloud lacks.
    for (const id of merged.push || []) _ledger.delete(id);
    const changedLocal = merged.removed.length || merged.pages.length !== local.length
      || merged.pages.some((p, i) => p !== local[i] && JSON.stringify(p) !== JSON.stringify(local[i]));
    // Typing in a field (or an edit not yet collected) must not be redrawn away by a merge, least of all by a background retry:
    // leave the phone copy alone and try again in a few seconds.
    if (changedLocal && drawsPages() && editingNow()) {
      _pullOwed = true;
      // The ledger above now holds the cloud's stamps. For a page the cloud wins (newer there, or deleted there) the phone still
      // holds its older copy, and a save made during the wait would push that copy over the cloud's (the stamps differ, so it
      // reads as changed). Record the phone's own stamp for those: only a page really edited here is sent before the merge lands.
      const kept = new Set(merged.pages);
      for (const lp of local) if (lp && !kept.has(lp)) _ledger.set(String(lp.id), L().mtOf(lp));
      emit('syncing');
      retryWhenIdle();
      return;
    }
    _lastPull = Date.now(); _pullOwed = false; _deferN = 0; clearTimeout(_idleT);   // cleared only once a pull really merged (a failed one stays owed)
    if (changedLocal) {
      localStorage.setItem(STORE, JSON.stringify(merged.pages));
      if (typeof window.loadPages === 'function') window.loadPages();
    }
    if (restored && typeof window.hideBanner === 'function' && localStorage.getItem('nbd_user_config')) window.hideBanner();
    if (changedLocal || restored) {
      // The CURRENT view — forcing renderDash() here left `cur` on a page the
      // screen wasn't showing, and the next tab tap wiped that page's rows.
      if (typeof window.dsRefreshView === 'function') window.dsRefreshView();
    }
    // Isolated: a failing pages push must not skip the workout sync (or the reverse).
    let failed = false;
    try { await pushToFirestore(merged.pages); } catch (e) { failed = true; console.warn('[ds-sync] pages push failed', e && e.code); }
    try { await syncWorkouts(); } catch (e) { failed = true; console.warn('[ds-sync] workout sync failed', e && e.code); }
    if (settingsFailed) failed = true;
    if (failed) showError('Sync error');
    else { _synced = true; showBadge(merged.pages.length + ' days loaded', '#2ECC8A'); chipOk(); }
  } catch(e) { showError('Sync error'); }
}
// Pull again when the app comes back (audit 2026-11-14 #5). The pull used to run only at sign-in, so a phone left open on
// today's page kept its old copy while another device logged to the same day, and its next save (the whole page, newer mt)
// threw those entries away. At most every 15 s; never offline, mid-sync, or while a field is being typed in (onAuth defers).
let _lastPull = 0, _lastTry = 0;
const REPULL_MS = 15000;
async function refreshOnReturn() {
  if (!_uid || !_user || _paused || _authRuns || _retrying) return;
  if (typeof document !== 'undefined' && document.visibilityState && document.visibilityState !== 'visible') return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  if (Date.now() - Math.max(_lastPull, _lastTry) < REPULL_MS) return;   // a failed pull is throttled too
  _lastTry = Date.now();
  // Never synced (opened with no signal; a background page can miss the 'online' event): coming back is the retry.
  if (!_synced) { retrySync(); return; }
  _retrying = true; _quiet = true;
  try { await onAuth(_user); } catch (e) { console.warn('[ds-sync] re-pull failed', e && e.code); }
  finally { _quiet = false; _retrying = false; }
}
if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') document.addEventListener('visibilitychange', refreshOnReturn);
if (typeof window.addEventListener === 'function') window.addEventListener('pageshow', refreshOnReturn);

onAuthStateChanged(auth, onAuth);

/**
 * tests/ds-settings-replace-fields-2026-12-01.test.js
 *
 * WHY: ds-firebase-sync.js pushSettingsOrThrow wrote userSettings/{uid} with setDoc(..., { merge: true }). Firestore's merge is
 * deep: a map key the patch leaves out keeps its cloud value. Pruning drops keys locally (eod-logic KEEP_DAYS dates, a lift's
 * notes past MAX_LIFTS, review-ui's old weeks), so the cloud copy kept every entry ever written: the document only grew toward the
 * 1 MiB per-document limit all 17 synced settings share, and a first sync on another device pulled the dropped entries back.
 * Proved on the real Firestore emulator on 2026-12-01 before the fix (merge:true kept a pruned date and a dropped lift).
 *
 * NOW: the push sends { mergeFields: Object.keys(patch) }. Each field it sends is replaced whole; fields it does not send (other
 * apps' settings on the same document) are left alone. tests/helpers/ds-sync-harness.js models both write modes.
 *
 * Runs the REAL sync module in the harness. Run: node tests/ds-settings-replace-fields-2026-12-01.test.js
 */
'use strict';
const { boot } = require('./helpers/ds-sync-harness.js');

let passed = 0, failed = 0;
function ok(label, cond, detail) { if (cond) { console.log('  ✓ ' + label); passed++; } else { console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); failed++; } }
const keys = (o) => Object.keys(o || {}).sort().join(',');
const T0 = 1764500000000;

(async () => {
  console.log('\n1. a push replaces each settings field whole');
  const cloud = {
    'userSettings/U1': {
      dsEod: { '2026-01-01': 'pruned long ago', '2026-01-02': 'old copy' }, dsEodAt: T0 - 5000,
      dsCoachNotes: { bench: [{ d: '2026-01-02', t: 'dropped lift' }], squat: [{ d: '2026-01-02', t: 'old' }] }, dsCoachNotesAt: T0 - 5000,
      crmTheme: { keep: 'another app' },
    },
  };
  const h = boot({ now: T0, cloud, storage: {
    nbd_last_uid: 'U1', nbd_ds_workouts: [],
    nbd_ds_eod: { '2026-01-02': 'b', '2026-01-03': 'c' }, nbd_ds_eod_at: String(T0 - 1000),
    nbd_ds_coach_notes: { squat: [{ d: '2026-01-03', t: 'new' }] }, nbd_ds_coach_notes_at: String(T0 - 1000),
  } });
  await h.signIn('U1');
  await h.advance(20000);
  let doc = h.cloud.get('userSettings/U1') || {};
  ok('sign-in sync: the cloud end-of-day notes are exactly this device\'s (the pruned date is gone)', keys(doc.dsEod) === '2026-01-02,2026-01-03', keys(doc.dsEod));
  ok('…and the lift notes are exactly this device\'s (the dropped lift is gone)', keys(doc.dsCoachNotes) === 'squat' && doc.dsCoachNotes.squat[0].t === 'new', JSON.stringify(doc.dsCoachNotes));
  ok('a field the push does not send (another app\'s setting) is left alone', doc.crmTheme && doc.crmTheme.keep === 'another app', JSON.stringify(doc.crmTheme));

  // Pruning on this device later: the oldest date goes, a newer one arrives; the next push must drop it in the cloud too.
  h.store.set('nbd_ds_eod', JSON.stringify({ '2026-01-03': 'c', '2026-01-04': 'd' }));
  h.store.set('nbd_ds_eod_at', String(h.now()));
  await h.window.NBDDsCloud.pushSettings();
  await h.flush();
  doc = h.cloud.get('userSettings/U1') || {};
  ok('a later push after pruning removes the pruned date from the cloud', keys(doc.dsEod) === '2026-01-03,2026-01-04', keys(doc.dsEod));
  ok('…and still leaves the other app\'s setting alone', doc.crmTheme && doc.crmTheme.keep === 'another app');

  console.log('\n2. a second device signing in does not get the dropped entries back');
  const h2 = boot({ now: h.now() + 60000, cloud: Object.fromEntries([...h.cloud.entries()]), storage: { nbd_last_uid: 'U1', nbd_ds_workouts: [] } });
  await h2.signIn('U1');
  await h2.advance(20000);
  ok('the new device\'s end-of-day notes are the pruned set', keys(h2.read('nbd_ds_eod')) === '2026-01-03,2026-01-04', keys(h2.read('nbd_ds_eod')));
  ok('the new device\'s lift notes have no dropped lift', keys(h2.read('nbd_ds_coach_notes')) === 'squat', keys(h2.read('nbd_ds_coach_notes')));

  console.log('\n3. a device whose sign-in sync has not compared settings yet does not push a stale copy over a newer one');
  {
    const newer = { 'userSettings/U1': { dsEod: { '2026-02-01': 'phone', '2026-02-02': 'phone' }, dsEodAt: T0 + 50000 } };
    const opts = { now: T0 + 60000, cloud: newer, failReads: /^userSettings\//, storage: {
      nbd_last_uid: 'U1', nbd_ds_workouts: [], nbd_ds_eod: { '2026-01-20': 'stale laptop' }, nbd_ds_eod_at: String(T0) } };
    const s = boot(opts);
    await s.signIn('U1');
    await s.advance(5000);
    // A save on the stale device while its settings read keeps failing: the old merge kept the phone's dates by luck; a whole-field
    // write would wipe them, so nothing may be sent until the sync has compared the two copies.
    s.store.set('nbd_ds_eod', JSON.stringify({ '2026-01-20': 'stale laptop', '2026-02-03': 'typed now' }));
    s.store.set('nbd_ds_eod_at', String(s.now()));
    await s.window.NBDDsCloud.pushSettings();
    await s.flush();
    const c = s.cloud.get('userSettings/U1') || {};
    ok('settings read failed: a save sends nothing, and the cloud keeps the newer device\'s dates', keys(c.dsEod) === '2026-02-01,2026-02-02', keys(c.dsEod));
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

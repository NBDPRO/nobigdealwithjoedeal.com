/**
 * tests/ds-push-on-hide-2026-11-29.test.js
 *
 * Audit 2026-11-29, quick win 5. Two faults in the Daily Success cloud push (docs/pro/daily-success/ds-firebase-sync.js):
 *
 *   1. A save started a 2 s timer and only that timer pushed to the cloud. Tick a floor and switch apps: the phone
 *      freezes the page before the timer fires, so the cloud kept the old page until the next open, and another device
 *      opened in between could then win a whole-page conflict. Now going to the background (visibilitychange -> hidden)
 *      or closing (pagehide) sends what the last save left waiting, at once.
 *   2. A commit that never answered held the push forever: every later save waited behind it and the chip sat on
 *      SYNCING. Now a cloud write that has not answered in 20 s counts as failed (the usual retry takes over), unless
 *      the browser says it is offline: then Firestore has it queued, as before, and it lands when the network returns.
 *      Two pushes waiting behind a third used to start together when it finished; they now go one at a time.
 *
 * Runs the real sync module in tests/helpers/ds-sync-harness.js (in-memory cloud, virtual clock). Nothing here touches a
 * real project.
 *
 * Run: node tests/ds-push-on-hide-2026-11-29.test.js
 */
'use strict';
const { boot } = require('./helpers/ds-sync-harness.js');

let passed = 0, failed = 0;
function ok(label, cond, detail) { if (cond) { console.log('  ✓ ' + label); passed++; } else { console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); failed++; } }
const DAY = '2026-11-29', DOC = 'users/U1/ds_pages/1';
const pg = (mt, data) => ({ id: 1, dk: DAY, suf: 1, name: '', data, kpi: {}, exercises: [], mt });
const start = (extra) => Object.assign({ storage: { nbd_last_uid: 'U1', nbd_dsp_v1: [pg(100, { a: '1' })] }, cloud: { [DOC]: pg(100, { a: '1' }) } }, extra || {});
// A save as app.js makes it: the page is written to the phone, then savePages() runs (the sync wraps it once signed in).
const save = (h, mt, data) => { h.store.set('nbd_dsp_v1', JSON.stringify([pg(mt, data)])); h.window.savePages(); };
const chip = (h) => (h.chipEvents[h.chipEvents.length - 1] || {}).cloud;
const inCloud = (h) => (h.cloud.get(DOC) || {}).data || {};

(async () => {
  console.log('\n1. going to the background sends the waiting save at once');
  {
    const h = boot(start()); await h.signIn('U1'); await h.advance(1000);
    save(h, 200, { a: '1', floor: 'ticked' });
    await h.flush();
    ok('control: a save alone has not reached the cloud before its 2 s timer', !inCloud(h).floor, JSON.stringify(inCloud(h)));
    h.document.visibilityState = 'hidden';
    await h.fireDocument('visibilitychange');
    ok('the tick is in the cloud as soon as the app is hidden', inCloud(h).floor === 'ticked', JSON.stringify(inCloud(h)));
    ok('...and the chip says synced', chip(h) === 'synced', chip(h));
    const n = h.commits.total;
    await h.advance(5000);
    ok('...once: the 2 s timer does not send it a second time', h.commits.total === n, n + ' -> ' + h.commits.total);
  }
  {
    const h = boot(start()); await h.signIn('U1'); await h.advance(1000);
    save(h, 200, { a: '1', floor: 'ticked' });
    await h.fireWindow('pagehide');
    ok('closing the page (pagehide) sends it too', inCloud(h).floor === 'ticked', JSON.stringify(inCloud(h)));
  }
  {
    // An edit still on screen (not collected yet): the hide asks app.js to save it first, whichever listener runs first.
    let h = null;
    h = boot(start({ window: { flushDirty() { save(h, 300, { a: '1', note: 'typed, not saved yet' }); } } }));
    await h.signIn('U1'); await h.advance(1000);
    h.document.visibilityState = 'hidden';
    await h.fireDocument('visibilitychange');
    ok('an edit not yet saved is saved and sent on the way out', inCloud(h).note === 'typed, not saved yet', JSON.stringify(inCloud(h)));
  }

  console.log('\n2. guards');
  {
    const h = boot(start()); await h.signIn('U1'); await h.advance(5000);
    const n = h.commits.total;
    h.document.visibilityState = 'hidden';
    await h.fireDocument('visibilitychange'); await h.fireWindow('pagehide');
    ok('nothing waiting: hiding the app writes nothing', h.commits.total === n, n + ' -> ' + h.commits.total);
    h.document.visibilityState = 'visible';
    save(h, 200, { a: '2' });
    await h.fireDocument('visibilitychange');
    ok('coming back to the app is not a push (the 2 s timer still decides)', inCloud(h).a === '1', JSON.stringify(inCloud(h)));
    await h.advance(2100);
    ok('control: ...and that timer still sends it', inCloud(h).a === '2', JSON.stringify(inCloud(h)));
  }
  {
    const h = boot({ storage: { nbd_dsp_v1: [pg(100, { a: '1' })] } });
    await h.signIn(null);
    h.window.savePages();
    h.document.visibilityState = 'hidden';
    await h.fireDocument('visibilitychange'); await h.fireWindow('pagehide');
    ok('signed out: nothing is sent', h.cloud.size === 0 && h.queued.length === 0 && h.commits.total === 0);
  }

  console.log('\n3. a push that never answers');
  {
    const o = start(); const h = boot(o); await h.signIn('U1'); await h.advance(1000);
    o.holdWrites = new Promise(() => {});          // a dead connection the phone still calls online
    save(h, 200, { a: '2' });
    await h.advance(2500);
    ok('control: the chip says syncing while the push is out', chip(h) === 'syncing', chip(h));
    await h.advance(15000);
    ok('control: ...and still does 15 s later', chip(h) === 'syncing', chip(h));
    await h.advance(6000);                         // the limit for this two-document write is 20.6 s
    ok('after about 20 s without an answer the chip says not synced', chip(h) === 'failed', chip(h));
    ok('...and the pill says so', h.badges.includes('Sync failed'), h.badges.join(' | '));
    delete o.holdWrites;                           // the connection is back
    save(h, 300, { a: '3' });
    await h.advance(2500);
    ok('the next save is not stuck behind the dead one', inCloud(h).a === '3', JSON.stringify(inCloud(h)));
    ok('...and the chip is back to synced', chip(h) === 'synced', chip(h));
  }
  {
    // the same limit on the other cloud writes: a sign-in sync, and a finished workout
    const o = start({ holdWrites: new Promise(() => {}) }); const h = boot(o);
    await h.signIn('U1'); await h.advance(5000);
    ok('control: a sign-in whose write is out says syncing', chip(h) === 'syncing', chip(h));
    await h.advance(15500);                        // 20.5 s in: timed out, and the first automatic retry (2 s later) has not started
    ok('...and says not synced after 20 s, instead of syncing for good', chip(h) === 'failed', chip(h));
    let sent = 'pending';
    h.window.NBDDsCloud.pushWorkout({ id: 'w1', date: DAY, mt: 5 }).then((r) => { sent = r; });
    await h.advance(25000);
    ok('a finished workout whose write never answers reports false (it is retried), not nothing', sent === false, String(sent));
  }
  {
    // A first backup of 300 pages on a weak signal is slow, not stuck: the limit grows with the number of documents in the write
    // (20 s + 0.3 s each), or a big first sync would be called failed and sent again, over and over.
    const many = Array.from({ length: 300 }, (_, i) => ({ id: i + 10, dk: '2025-01-' + String((i % 28) + 1).padStart(2, '0'), suf: 1, name: '', data: { n: String(i) }, kpi: {}, exercises: [], mt: 50 }));
    const o = { storage: { nbd_last_uid: 'U1', nbd_dsp_v1: many }, holdWrites: new Promise(() => {}) };
    const h = boot(o);
    await h.signIn('U1'); await h.advance(60000);
    ok('a 301-document first backup is still "syncing" after a minute, not "failed"', chip(h) === 'syncing' && !h.chipEvents.some((e) => e.cloud === 'failed'), chip(h));
    await h.advance(51000);                        // 111 s in: past 20 s + 301 x 0.3 s
    ok('...and is called failed once its own, longer limit has passed', h.chipEvents.some((e) => e.cloud === 'failed'));
  }
  {
    const h = boot(start()); await h.signIn('U1'); await h.advance(1000);
    h.goOffline();
    save(h, 200, { a: '2' });
    await h.advance(120000);
    ok('offline is not a failure: no "Sync failed", no failed chip (Firestore has the write queued)',
      !h.badges.includes('Sync failed') && !h.chipEvents.some((e) => e.cloud === 'failed'), h.badges.join(' | '));
    ok('control: the write is waiting, not in the cloud yet', h.queued.length > 0 && inCloud(h).a === '1');
    await h.goOnline(); await h.advance(1000);
    ok('...and it lands when the network returns', inCloud(h).a === '2' && chip(h) === 'synced', JSON.stringify(inCloud(h)) + ' ' + chip(h));
  }

  console.log('\n4. pushes go one at a time');
  {
    const o = start(); const h = boot(o); await h.signIn('U1'); await h.advance(1000);
    const base = h.commits.max;
    let release = null;
    o.holdWrites = new Promise((r) => { release = r; });
    save(h, 200, { a: '2' }); await h.advance(2100);     // push A is out, held
    save(h, 300, { a: '3' }); await h.advance(2100);     // a second push waits behind it
    save(h, 400, { a: '4' }); await h.advance(2100);     // and a third
    ok('control: one commit is out and held', h.commits.now === 1 && inCloud(h).a === '1', h.commits.now + ' ' + JSON.stringify(inCloud(h)));
    delete o.holdWrites; release();
    await h.flush(); await h.advance(100);
    ok('the two that waited did not start together', Math.max(base, h.commits.max) === Math.max(base, 1), 'max in flight ' + h.commits.max);
    ok('...and the newest save is what the cloud holds', inCloud(h).a === '4', JSON.stringify(inCloud(h)));
  }

  console.log('\n5. nothing is pushed before the first pull has answered');
  {
    // Open the app, tick a floor, switch away, all before the sign-in pull came back. With nothing known of the cloud yet, a
    // push at that moment sent EVERY page whole: yesterday's page, which the laptop had edited since, went back to this phone's
    // older copy. The save now waits for the pull's own merge and push.
    const YDAY = 'users/U1/ds_pages/7';
    const yPhone = { id: 7, dk: '2026-11-28', suf: 1, name: '', data: { 'l-win': 'phone, older' }, kpi: {}, exercises: [], mt: 50 };
    const yCloud = { id: 7, dk: '2026-11-28', suf: 1, name: '', data: { 'l-win': 'laptop, newer' }, kpi: {}, exercises: [], mt: 90 };
    let release = null;
    const o = { storage: { nbd_last_uid: 'U1', nbd_dsp_v1: [yPhone, pg(100, { a: '1' })] }, cloud: { [YDAY]: yCloud, [DOC]: pg(100, { a: '1' }) },
      holdReads: new Promise((r) => { release = r; }) };
    const h = boot(o);
    await h.signIn('U1');                           // the pull is out and has not answered
    h.store.set('nbd_dsp_v1', JSON.stringify([yPhone, pg(200, { a: '1', floor: 'ticked' })])); h.window.savePages();
    h.document.visibilityState = 'hidden';
    await h.fireDocument('visibilitychange');
    await h.advance(3000);
    ok('before the pull answers, the laptop\'s newer page is not overwritten by this phone\'s older copy',
      h.cloud.get(YDAY).data['l-win'] === 'laptop, newer', h.cloud.get(YDAY).data['l-win']);
    ok('...because nothing at all was sent yet', h.commits.total === 0, 'commits ' + h.commits.total);
    h.document.visibilityState = 'visible';
    delete o.holdReads; release();
    await h.flush(); await h.advance(1000);
    ok('once the pull answers, the tick is merged and sent', inCloud(h).floor === 'ticked', JSON.stringify(inCloud(h)));
    ok('...the laptop\'s page is still the laptop\'s, in the cloud and now on the phone',
      h.cloud.get(YDAY).data['l-win'] === 'laptop, newer' && h.read('nbd_dsp_v1').find((p) => p.id === 7).data['l-win'] === 'laptop, newer');
    ok('...and the chip ends on synced', chip(h) === 'synced', chip(h));
  }
  {
    // the pull fails instead: the save is still on the phone, the chip says not synced, and the retry sends it
    const o = start({ failReads: /ds_pages$/ });
    const h = boot(o);
    await h.signIn('U1');
    save(h, 200, { a: '1', floor: 'ticked' });
    await h.advance(2500);
    ok('a failed first pull: the save is not sent blind', !inCloud(h).floor && h.commits.total === 0, JSON.stringify(inCloud(h)));
    ok('...and the chip says not synced', h.chipEvents.some((e) => e.cloud === 'failed'));
    delete o.failReads;
    await h.advance(30000);
    ok('...until a retry pulls first and then sends it', inCloud(h).floor === 'ticked' && chip(h) === 'synced', JSON.stringify(inCloud(h)) + ' ' + chip(h));
  }

  {
    // The sync is paused because another account was last on this phone and its pages could not be cleared (no purge function):
    // a save must not send that account's pages into this one's cloud.
    const h = boot({ storage: { nbd_last_uid: 'SOMEONE-ELSE', nbd_dsp_v1: [pg(100, { a: 'the other account' })] } });
    await h.signIn('U1'); await h.advance(5000);
    ok('control: the sync is paused', chip(h) === 'paused', chip(h));
    save(h, 200, { a: 'the other account, edited' });
    await h.advance(2500);
    h.document.visibilityState = 'hidden';
    await h.fireDocument('visibilitychange'); await h.fireWindow('pagehide');
    ok('paused: a save sends nothing to this account\'s cloud', h.cloud.size === 0 && h.commits.total === 0, 'docs ' + h.cloud.size + ', commits ' + h.commits.total);
    ok('...and the chip still says paused, not syncing', chip(h) === 'paused', h.chipEvents.map((e) => e.cloud).join(','));
    await h.advance(60000); await h.goOnline(); await h.advance(5000);
    ok('...a minute later, and after the network comes and goes, still paused and nothing sent', chip(h) === 'paused' && h.commits.total === 0, chip(h) + ', commits ' + h.commits.total);
  }

  console.log('\n6. opened with no signal: a save reaches the cloud when the signal returns, without a reload');
  {
    // Joe opens the home-screen app on a roof with no signal. The sign-in pull fails, the backoff retry runs offline (it can only
    // say "failed"), then he ticks a floor. The save's 2 s timer must not leave the chip on "syncing" with nothing armed: when the
    // network returns, the pull and the push must run on their own.
    const h = boot(start({ offline: true }));
    await h.signIn('U1');
    await h.advance(60000);                          // past the first backoff retries, all offline
    ok('control: opened offline, the chip says not synced', chip(h) === 'failed', chip(h));
    save(h, 200, { a: '1', floor: 'ticked' });
    await h.advance(2500);
    ok('after the save, the chip says not synced (the save is waiting for a pull), not syncing', chip(h) === 'failed', h.chipEvents.slice(-3).map((e) => e.cloud).join(','));
    ok('control: nothing sent or queued blind while offline', h.commits.total === 0 && h.queued.length === 0, 'commits ' + h.commits.total + ', queued ' + h.queued.length);
    await h.goOnline(); await h.advance(5000);
    ok('signal back: the tick is in the cloud', inCloud(h).floor === 'ticked', JSON.stringify(inCloud(h)));
    ok('...and the chip says synced', chip(h) === 'synced', chip(h));
  }
  {
    // the same, with the signal back inside the save's 2 s window (the chip still says syncing when the 'online' event lands)
    const h = boot(start({ offline: true }));
    await h.signIn('U1');
    await h.advance(60000);
    save(h, 200, { a: '1', floor: 'ticked' });
    await h.advance(500);
    await h.goOnline(); await h.advance(5000);
    ok('signal back before the save\'s timer fired: the tick still reaches the cloud', inCloud(h).floor === 'ticked', JSON.stringify(inCloud(h)));
    ok('...and the chip says synced', chip(h) === 'synced', chip(h));
  }
  {
    // the same, with the app switched away and back (hide pushes, show re-pulls) once the signal is back, and no 'online' event
    // reaching the page (a frozen background page can miss it)
    const h = boot(start({ offline: true }));
    await h.signIn('U1');
    await h.advance(60000);
    save(h, 200, { a: '1', floor: 'ticked' });
    await h.advance(60000);                          // the retry the save armed has run, offline, and armed nothing more
    h.document.visibilityState = 'hidden';
    await h.fireDocument('visibilitychange');
    await h.goOnline(true);                         // the network returns while hidden; the page does not hear it
    await h.advance(20 * 60000);
    ok('control: hidden, with no online event, nothing has run yet', !inCloud(h).floor && chip(h) === 'failed', JSON.stringify(inCloud(h)) + ' ' + chip(h));
    h.document.visibilityState = 'visible';
    await h.fireDocument('visibilitychange');
    await h.advance(5000);
    ok('coming back to the app runs the pull and the push: the tick is in the cloud', inCloud(h).floor === 'ticked', JSON.stringify(inCloud(h)));
    ok('...and the chip says synced', chip(h) === 'synced', chip(h));
  }
  {
    // the save made while the sign-in pull is still out (online, slow): the chip stays on syncing (it is), no extra retry
    // starts a second pull alongside it, and the pull's own merge sends the save
    let release = null;
    const o = start({ holdReads: new Promise((r) => { release = r; }) });
    const h = boot(o);
    await h.signIn('U1');
    save(h, 200, { a: '1', floor: 'ticked' });
    await h.advance(3000);
    ok('a save while the first pull is out: the chip says syncing, not failed', chip(h) === 'syncing' && !h.chipEvents.some((e) => e.cloud === 'failed'), h.chipEvents.map((e) => e.cloud).join(','));
    delete o.holdReads; release();
    await h.flush(); await h.advance(1000);
    ok('...and once it answers, the tick is in the cloud and the chip says synced', inCloud(h).floor === 'ticked' && chip(h) === 'synced', JSON.stringify(inCloud(h)) + ' ' + chip(h));
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

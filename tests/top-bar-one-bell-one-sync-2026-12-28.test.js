/**
 * tests/top-bar-one-bell-one-sync-2026-12-28.test.js - the CRM header has ONE
 * notification button and ONE sync button (Joe, 2026-12-28: "looks like we have
 * two notification centers now").
 *
 * What was wrong: the NBD OS tray showed its own unread count and its own
 * "Synced" beside the bell and the connection button. Its count was always 0
 * (99+ on the bell): system.js read window.NotifBell, which notif-bell.js never
 * sets on purpose, so the Notification Center and the lock screen were empty too.
 *
 * Runs the REAL js/notif-bell.js, js/connection-status-btn.js, os/system-logic.js
 * and os/system.js together over the fake DOM in tests/lib/nbd-os-home-harness.js.
 *
 * Run: node tests/top-bar-one-bell-one-sync-2026-12-28.test.js
 */
'use strict';
const vm = require('vm');
const { read, makeWin, text, click } = require('./lib/nbd-os-home-harness.js');

let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? '\n      ' + String(detail).slice(0, 400) : '')); }
}
const flush = () => new Promise((r) => setImmediate(r));
async function G(fn) { try { await fn(); } catch (e) { ok('section ran without throwing', false, e && e.stack); } }

const FILES = ['docs/pro/js/notif-bell.js', 'docs/pro/js/os/system.js', 'docs/pro/js/connection-status-btn.js'];
const NOTES = [
  { id: 'n1', type: 'deal_accepted', title: 'Deal accepted', message: 'Pat Sample said yes', read: false, dismissed: false, createdAt: new Date(2026, 10, 9, 9) },
  { id: 'n2', type: 'portal_message', title: 'Portal message', message: 'Lee Sample wrote', read: false, dismissed: false, createdAt: new Date(2026, 10, 9, 10) },
];

function page(o) {
  o = o || {};
  const T = makeWin({ surface: 'desk', plan: null, home: { phone: [], desk: [] } });
  const W = T.W, d = T.document;
  const header = d.createElement('header');
  header.innerHTML = '<div class="hright"><div>' +
    '<div class="pos-rel"><button id="recentBtn">r</button></div>' +
    '<div class="pos-rel"><button id="notifBtn" data-action="toggle" data-target="notifications"></button><span id="notifBadge">0</span>' +
    '<div id="notifDropdown"><div id="notifList"></div></div></div></div></div><span id="crmHealthBadge" class="nbadge ' + (o.health || 'healthy') + '"></span>';
  d.body.appendChild(header);
  const qs = d.querySelector;   // the fake DOM has no child combinator and no :not()
  d.querySelector = (sel) => {
    if (sel.indexOf('.hright > div') !== 0) return qs(sel);
    return qs('.hright').children.filter((c) => c.tagName === 'DIV' && !(/:not\(#osTray\)/.test(sel) && c.id === 'osTray'))[0] || null;
  };
  W.MutationObserver = class { observe() {} disconnect() {} };
  W.sessionStorage = { getItem: () => '1', setItem() {} };
  W.navigator.onLine = o.online !== false;
  W._leads = [{ id: 'L1' }];
  W._notifications = NOTES.map((n) => Object.assign({}, n));
  W.auth = { currentUser: { uid: 'u1' } };
  W.NBDOfflineSync = { pending: () => o.changes || 0, countPending: () => Promise.resolve(o.changes || 0) };
  W.NBDPhotoQueueStore = { pendingForUid: () => Promise.resolve(o.photos || 0) };
  W.showToast = () => {};
  if (o.privacy) W.NBDOSActs = { privacy: () => true };
  FILES.filter((f) => !(o.noLayer && /os\/system/.test(f))).forEach((f) => vm.runInContext(read(f), W, { filename: f }));
  T.conn = () => d.getElementById('nbd-conn-btn');
  T.words = () => text(d.querySelector('.conn-label'));
  T.dot = () => d.querySelector('.conn-dot').className;
  return T;
}

(async () => {
  console.log('\n1. one bell, one sync button');
  await G(async () => {
    const T = page();
    await flush(); await flush();
    const d = T.document, tray = d.getElementById('osTray');
    ok('the tray is there, and on a calm day it is the clock alone', !!tray && tray.querySelectorAll('button').length === 1 && !!tray.querySelector('.os-tray-clock'), tray && tray.innerHTML);
    ok('nothing in the tray opens the notifications', !tray.querySelector('[data-panel="notifs"]'));
    ok('one sync button, in words: "Synced"', d.querySelectorAll('#nbd-conn-btn').length === 1 && T.words() === 'Synced' && !/Synced/.test(text(tray)));
    ok('the clock still opens the Control Center', (click(T.dom, tray.querySelector('.os-tray-clock')), text(d.getElementById('osSheetTitle')) === 'Control Center'));
  });

  console.log('\n2. the sync button says every state');
  await G(async () => {
    const at = async (o) => { const T = page(o); await flush(); await flush(); return T; };
    let T = await at({ changes: 2, photos: 1 });
    ok('changes and photos waiting -> "3 uploading", amber', T.words() === '3 uploading' && /loading/.test(T.dot()), T.words());
    ok('...and its label says what', /^3 uploading\. 2 changes and 1 photo still uploading\. Refresh$/.test(T.conn().getAttribute('aria-label')), T.conn().getAttribute('aria-label'));
    T = await at({ online: false });
    ok('offline -> "Offline", red', T.words() === 'Offline' && /offline/.test(T.dot()));
    T = await at({ online: false, changes: 1 });
    ok('offline with work saved here -> "Offline · 1"', T.words() === 'Offline · 1' && /1 change saved on this device/.test(T.conn().getAttribute('aria-label')), T.conn().getAttribute('aria-label'));
    T = await at({ health: 'error', photos: 2 });
    ok('a failed load wins over waiting photos -> "Sync failed", red', T.words() === 'Sync failed' && /offline/.test(T.dot()), T.words());
    ok('...and its hint offers the retry', T.conn().getAttribute('data-tooltip') === 'Connection error — tap to retry', T.conn().getAttribute('data-tooltip'));
    T = await at({ health: 'loading' });
    ok('still loading -> "Loading"', T.words() === 'Loading');
    T = await at({ noLayer: true, changes: 1 });
    ok('with the OS layer switched off it works alone', T.words() === '1 uploading' && !T.document.getElementById('osTray') && !T.document.getElementById('osBellMore'));
    ok('a tap still refreshes: it calls the lead loader', await (async () => {
      let n = 0; T.W.db = {}; T.W._loadLeads = () => { n++; return Promise.resolve(); };
      T.conn().onclick(); await flush();
      return n === 1 && T.words() === 'Refreshing';
    })(), T.words());
  });

  console.log('\n3. the bell reaches everything the gray circle did');
  await G(async () => {
    const T = page();
    await flush();
    const d = T.document, W = T.W;
    const dd = d.getElementById('notifDropdown'), more = d.getElementById('osBellMore');
    ok('the foot of the bell\'s list opens the Notification Center', !!more && dd.contains(more) && dd.children[dd.children.length - 1] === more && /Notification Center/.test(text(more)));
    dd.style.display = 'flex';
    more.focus();
    click(T.dom, more);
    const body = text(d.getElementById('osSheetBody'));
    ok('it opens with the bell\'s own items in it (it was always empty)', text(d.getElementById('osSheetTitle')) === 'Notification Center' && /Deal accepted/.test(body) && /Portal message/.test(body), body);
    W.NBDOS.close();
    W.showToast('Sample estimate saved', 'success');
    W.NBDOS.open('notifs');
    const jump = d.querySelector('[data-key="history"]');
    ok('this session\'s earlier messages are there, one tap down from the top', !!jump && text(jump) === 'Earlier messages (1)' && /Sample estimate saved/.test(text(d.getElementById('osNcHistory'))), text(d.getElementById('osSheetBody')));
    if (jump) click(T.dom, jump);
    ok('...and the tap lands on them', d.activeElement === d.getElementById('osNcHistory'));
    W.NBDOS.close(); dd.style.display = 'flex'; more.focus(); click(T.dom, more);
    ok('the bell\'s list closes under it', dd.style.display === 'none');
    W.NBDOS.close();
    ok('closing puts focus back on the bell', d.activeElement === d.getElementById('notifBtn'));
    W.NBDOS.refresh(); W.NBDOS.refresh();
    ok('repaints never add a second one', d.querySelectorAll('#osBellMore').length === 1);
    W.NBDOS.lock();
    ok('the lock screen counts them too, no names', /2 notifications waiting/.test(text(d.getElementById('osLock'))) && !/Sample/.test(text(d.getElementById('osLock'))), text(d.getElementById('osLock')));
    W.NBDOS.unlock();
    W.NBDOS.off();
    ok('the kill switch takes the link away and leaves the bell', !d.getElementById('osBellMore') && !!d.getElementById('notifBtn'));
  });

  console.log('\n4. a privacy mode ("In a home")');
  await G(async () => {
    const T = page({ privacy: true });
    await flush();
    const d = T.document;
    const ev = click(T.dom, d.getElementById('notifBtn'));
    const body = text(d.getElementById('osSheetBody'));
    ok('the bell opens the Notification Center, not its list of names', !!ev && ev.stopped === true && text(d.getElementById('osSheetTitle')) === 'Notification Center');
    ok('...which names no customer and says how many wait', !/Sample/.test(body) && /2 more wait/.test(body), body);
    const N = page();
    await flush();
    const e2 = click(N.dom, N.document.getElementById('notifBtn'));
    ok('control: outside it the bell\'s own click is left alone', !e2.stopped && !N.document.getElementById('osSheet'));
  });

  console.log('\n5. wiring');
  {
    const code = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '');
    ok('system.js never reads window.NotifBell (it is not there)', !/\bw\.NotifBell\b/.test(code(read('docs/pro/js/os/system.js'))));
    ok('the home clock widget reads syncItem, not the tray', /L\.syncItem\(/.test(read('docs/pro/js/os/home.js')) && !/trayItems/.test(read('docs/pro/js/os/home.js')));
    ok('phones: the words are hidden, the dot stays', /@media \(max-width:768px\) \{\s*\.conn-label \{ display:none; \}/.test(read('docs/pro/js/connection-status-btn.js')));
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})();

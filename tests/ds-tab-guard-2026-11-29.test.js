/**
 * tests/ds-tab-guard-2026-11-29.test.js
 *
 * Audit 2026-11-29, quick win 6: every Daily Success window keeps its own copy of ALL pages in memory and savePages()
 * writes the whole list, so a window opened earlier saved its older list over whatever another window (a second tab, or
 * the installed Workout app's sync) had saved since. Signed out, that change was gone for good.
 *
 * docs/pro/daily-success/js/ds-tab-guard.js merges at save time and loads another window's save when nothing is being
 * typed. This suite runs several windows over one shared localStorage (tests/helpers/ds-tab-harness.js): each runs the
 * real ds-sync-logic.js, the real page store cut out of app.js, and the real guard. The first block is the bug itself,
 * with the guard off, so every "kept" below is known to be the guard's doing.
 *
 * Run: node tests/ds-tab-guard-2026-11-29.test.js
 */
'use strict';
const { makeNet } = require('./helpers/ds-tab-harness.js');

let passed = 0, failed = 0;
function ok(label, cond, detail) { if (cond) { console.log('  ✓ ' + label); passed++; } else { console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); failed++; } }
const KEY = 'nbd_dsp_v1';
const pg = (id, dk, data) => ({ id, dk, suf: 1, name: '', data: data || {}, kpi: { doors: 0 }, exercises: [], objections: [], commissions: [], mt: 100 });
const two = () => ({ [KEY]: [pg(1, '2026-11-27', { 'l-win': 'old' }), pg(2, '2026-11-28', { 'l-task': 'old' })] });
const val = (p, k) => (p && p.data ? p.data[k] : undefined);

(async () => {
  console.log('\n1. the bug, with the guard off (two windows still on the old code)');
  {
    const net = makeNet(two());
    const A = net.open({ guard: false }), B = net.open({ guard: false });
    A.edit(1, 'l-win', 'typed in window A'); net.tick(1000); A.save();
    ok('control: window A\'s edit is stored', val(net.storedPage(1), 'l-win') === 'typed in window A');
    B.edit(2, 'l-task', 'typed in window B'); net.tick(1000); B.save();
    ok('control: the older window\'s save throws window A\'s edit away', val(net.storedPage(1), 'l-win') === 'old', val(net.storedPage(1), 'l-win'));
  }

  console.log('\n2. at save time: nothing another window saved more recently is discarded');
  {
    // The same steps. The 'storage' event never arrives (a frozen background tab): the save itself has to notice.
    const net = makeNet(two());
    const A = net.open(), B = net.open();
    A.edit(1, 'l-win', 'typed in window A'); net.tick(1000); A.save();
    B.edit(2, 'l-task', 'typed in window B'); net.tick(1000); B.save();
    ok('window A\'s edit is still stored after window B saves', val(net.storedPage(1), 'l-win') === 'typed in window A', val(net.storedPage(1), 'l-win'));
    ok('...and so is window B\'s own', val(net.storedPage(2), 'l-task') === 'typed in window B');
    ok('window B knows it is behind', B.guard().behind() === true);
    const draws = B.redraws();
    await net.advance(10);
    ok('...and a moment later holds window A\'s edit itself, and redraws', val(B.page(1), 'l-win') === 'typed in window A' && B.redraws() > draws && B.guard().behind() === false);
    // window B saves again: nothing is lost on the second round either
    B.edit(2, 'l-task', 'typed in window B, again'); net.tick(1000); B.save();
    ok('a later save from window B keeps both', val(net.storedPage(1), 'l-win') === 'typed in window A' && val(net.storedPage(2), 'l-task') === 'typed in window B, again');
  }
  {
    // The other window is still on the old code (a tab opened before the update): it cannot be fixed from here, but
    // the guarded window puts its own newer page back the next time it saves or hears of the overwrite.
    const net = makeNet(two());
    const oldTab = net.open({ guard: false }), fresh = net.open();
    fresh.edit(1, 'l-win', 'typed in the new window'); net.tick(1000); fresh.save();
    oldTab.edit(2, 'l-task', 'typed in the old tab'); net.tick(1000); oldTab.save();
    ok('control: the old tab overwrote it', val(net.storedPage(1), 'l-win') === 'old');
    await net.deliver(); await net.advance(10);
    ok('the guarded window puts its newer page back when it hears of the overwrite', val(net.storedPage(1), 'l-win') === 'typed in the new window', val(net.storedPage(1), 'l-win'));
    ok('...and keeps the old tab\'s edit too', val(net.storedPage(2), 'l-task') === 'typed in the old tab' && val(fresh.page(2), 'l-task') === 'typed in the old tab');
  }
  {
    // A page made in another window, and a page deleted there.
    const net = makeNet(two());
    const A = net.open(), B = net.open();
    const made = A.newPage('2026-11-29');
    A.edit(made, 'l-win', 'today, from window A'); net.tick(1000); A.save();
    A.del(2);
    net.tick(1000);
    B.edit(1, 'l-win', 'typed in window B'); B.save();
    const ids = net.stored().map((p) => String(p.id));
    ok('a page another window made is kept', ids.includes(made) && val(net.storedPage(made), 'l-win') === 'today, from window A', ids.join());
    ok('a page another window deleted is not brought back', !ids.includes('2'), ids.join());
    ok('...and window B\'s own edit is stored', val(net.storedPage(1), 'l-win') === 'typed in window B');
    B.show(2);
    await net.advance(10);
    ok('window B drops the deleted page too, and leaves it for the Dashboard', !B.pages().some((p) => String(p.id) === '2') && B.cur() === -1, 'cur ' + B.cur());
  }

  {
    // The SAME page edited in both windows, in different fields (ds-sync-logic.js merges per field since 2026-11-29): the page
    // window B saves is the newer page, but it must not take window A's field back to what window B last saw.
    const net = makeNet(two());
    const A = net.open(), B = net.open();
    A.edit(1, 'l-win', 'typed in window A'); net.tick(1000); A.save();
    B.edit(1, 'l-task', 'typed in window B'); net.tick(1000); B.save();
    ok('the same page, different fields, two windows: both fields are stored', val(net.storedPage(1), 'l-win') === 'typed in window A' && val(net.storedPage(1), 'l-task') === 'typed in window B', JSON.stringify(net.storedPage(1).data));
    await net.deliver(); await net.advance(10);
    ok('...and both windows end up holding both', [A, B].every((w) => val(w.page(1), 'l-win') === 'typed in window A' && val(w.page(1), 'l-task') === 'typed in window B'));
    let rounds = 0;
    while (net.waiting() && rounds < 30) { await net.deliver(1); await net.advance(10); rounds++; }
    const settled = net.writes(KEY);
    await net.advance(10000);
    ok('...without writing back and forth', net.waiting() === 0 && rounds < 30 && net.writes(KEY) === settled, 'rounds ' + rounds);
  }

  {
    // Review 2026-11-29: the cloud push clears the delete list (nbd_dsp_tomb) about 2 s after a delete, once it answers. A second
    // window that could not catch up in that time (a field has focus, and focus stays in a background tab) still holds the page.
    // When it is let go or next saves, it must not put the page back: the deleting window would then load it, and its next save
    // would push the page to the cloud as not deleted.
    const net = makeNet(two());
    const A = net.open(), B = net.open();
    B.show(1); B.focus('TEXTAREA');
    A.del(2);
    A.sandbox.localStorage.removeItem('nbd_dsp_tomb');   // what pushToFirestore does once the push answers
    await net.deliver(); await net.advance(5000);
    ok('control: window B, typing, still holds the deleted page', B.pages().some((p) => String(p.id) === '2'));
    ok('control: the delete list is already cleared', net.stored('nbd_dsp_tomb') === null);
    B.blur(); await net.advance(4000); await net.deliver(); await net.advance(4000);
    const ids = (net.stored() || []).map((p) => String(p.id));
    ok('window B let go after the delete list was cleared: the deleted page is not stored again', !ids.includes('2'), ids.join());
    ok('...window B drops it too', !B.pages().some((p) => String(p.id) === '2'), B.pages().map((p) => p.id).join());
    ok('...and window A does not get it back', !A.pages().some((p) => String(p.id) === '2'), A.pages().map((p) => p.id).join());
  }
  {
    // the same, with window B saving an edit (to another page) while it is still typing
    const net = makeNet(two());
    const A = net.open(), B = net.open();
    B.show(1); B.focus('TEXTAREA');
    A.del(2);
    A.sandbox.localStorage.removeItem('nbd_dsp_tomb');
    await net.deliver(); await net.advance(5000);
    B.edit(1, 'l-win', 'typed in window B'); net.tick(1000); B.save();
    await net.deliver(); await net.advance(5000);
    const ids = (net.stored() || []).map((p) => String(p.id));
    ok('window B saves while typing: the deleted page is not stored again', !ids.includes('2'), ids.join());
    ok('...window B\'s own edit is stored', val(net.storedPage(1), 'l-win') === 'typed in window B');
    ok('...and window A does not get the page back', !A.pages().some((p) => String(p.id) === '2'), A.pages().map((p) => p.id).join());
  }
  {
    // A page brought back from Recently deleted is a page again: the record of its delete does not drop it later.
    const net = makeNet(two());
    const A = net.open(), B = net.open();
    A.del(2);
    A.sandbox.localStorage.removeItem('nbd_dsp_tomb');
    await net.deliver(); await net.advance(5000);
    // app.js restoreDeleted, without the trash: the page back in memory, off the delete list, marked restored, saved
    A.run('(function(){var pg={id:2,dk:"2026-11-28",suf:1,name:"",data:{"l-task":"restored"},kpi:{doors:0},exercises:[],objections:[],commissions:[],mt:Date.now()};pages.push(pg);dsRestoredMark(pg.id,true);savePages();})()');
    await net.deliver(); await net.advance(5000);
    ok('control: the restored page is stored and window B has it', val(net.storedPage(2), 'l-task') === 'restored' && val(B.page(2), 'l-task') === 'restored');
    // an old-code tab that never had it then overwrites the list; the guarded windows put the restored page back
    const oldTab = net.open({ guard: false });
    oldTab.run('pages=pages.filter(function(p){return String(p.id)!=="2";});');
    net.tick(1000); oldTab.edit(1, 'l-win', 'old tab'); oldTab.save();
    await net.deliver(); await net.advance(5000);
    ok('a restored page is kept like any other page (its delete record is gone)', val(net.storedPage(2), 'l-task') === 'restored', JSON.stringify((net.stored() || []).map((p) => p.id)));
  }
  {
    // the record of deletes does not grow for ever: one older than 90 days is dropped when the next delete is recorded
    const day = 864e5;
    const net = makeNet(Object.assign(two(), { nbd_dsp_gone: { 98: 1764400000000 - day, 99: 1764400000000 - 91 * day } }));
    const A = net.open();
    A.del(1);
    const g = net.stored('nbd_dsp_gone') || {};
    ok('a delete is recorded; a record from yesterday is kept, one from 91 days ago is dropped', g['1'] && g['98'] && !g['99'], JSON.stringify(g));
  }

  console.log('\n3. when another window saves: load it, but never under a field being typed in');
  {
    const net = makeNet(two());
    const A = net.open(), B = net.open();
    B.show(2);
    const draws = B.redraws();
    const made = A.newPage('2026-11-20');           // an older day: it sorts BEFORE the page window B has open
    A.edit(1, 'l-win', 'typed in window A'); net.tick(1000); A.save();
    ok('control: nothing reaches window B before the event does', val(B.page(1), 'l-win') === 'old');
    await net.deliver();
    ok('window B loads the other window\'s save', val(B.page(1), 'l-win') === 'typed in window A' && B.pages().length === 3);
    ok('...redraws', B.redraws() > draws);
    ok('...and stays on the page it had open (the list is in another order now)', B.shownId() === '2', 'showing ' + B.shownId() + ', made ' + made);
  }
  {
    const net = makeNet(two());
    const A = net.open(), B = net.open();
    B.show(2); B.focus('TEXTAREA');
    const draws = B.redraws();
    A.edit(2, 'l-task', 'typed in window A'); net.tick(1000); A.save();
    await net.deliver(); await net.advance(2000);
    ok('a field has focus: nothing is loaded or redrawn under it', val(B.page(2), 'l-task') === 'old' && B.redraws() === draws);
    B.blur();
    await net.advance(4000);
    ok('once the field is let go, the other window\'s save is loaded', val(B.page(2), 'l-task') === 'typed in window A' && B.redraws() > draws);
  }
  {
    // Still typing, so still not loaded: every save in between has to keep the other window's edit, not only the first.
    const net = makeNet(two());
    const A = net.open(), B = net.open();
    B.show(2); B.focus('TEXTAREA');
    A.edit(1, 'l-win', 'typed in window A'); net.tick(1000); A.save();
    B.edit(2, 'l-task', 'typing'); net.tick(1000); B.save();
    await net.advance(1000);
    B.edit(2, 'l-task', 'typing more'); net.tick(1000); B.save();
    await net.advance(1000);
    B.edit(2, 'l-task', 'typing even more'); net.tick(1000); B.save();
    ok('three saves while typing: the other window\'s edit is kept through all of them', val(net.storedPage(1), 'l-win') === 'typed in window A' && val(net.storedPage(2), 'l-task') === 'typing even more', val(net.storedPage(1), 'l-win'));
    ok('control: this window still has not loaded it (a field has focus)', val(B.page(1), 'l-win') === 'old');
  }
  {
    const net = makeNet(two());
    const A = net.open(), B = net.open();
    B.setDirty(true);                               // app.js holds an edit it has not collected yet
    A.edit(1, 'l-win', 'typed in window A'); net.tick(1000); A.save();
    await net.deliver(); await net.advance(2000);
    ok('an edit not collected yet holds the load back the same way', val(B.page(1), 'l-win') === 'old');
    B.setDirty(false);
    await net.advance(4000);
    ok('...and it lands afterwards', val(B.page(1), 'l-win') === 'typed in window A');
  }

  console.log('\n4. it settles, and it stays out of the way');
  {
    const net = makeNet(two());
    const A = net.open(), B = net.open(), C = net.open();
    A.edit(1, 'l-win', 'A'); net.tick(1000); A.save();
    B.edit(2, 'l-task', 'B'); net.tick(1000); B.save();
    C.newPage('2026-11-29');
    let rounds = 0;
    while (net.waiting() && rounds < 30) { await net.deliver(1); await net.advance(10); rounds++; }
    const before = net.writes(KEY);
    await net.deliver(); await net.advance(10000);
    ok('three windows stop writing once they agree (no storage-event loop)', net.waiting() === 0 && rounds < 30 && net.writes(KEY) === before, 'rounds ' + rounds + ', writes ' + before + ' -> ' + net.writes(KEY));
    const same = [A, B, C].map((w) => JSON.stringify(w.pages().map((p) => [String(p.id), p.data]).sort()));
    ok('...and all three hold the same pages', same[0] === same[1] && same[1] === same[2] && A.pages().length === 3, same.join('\n'));
    ok('...with every edit in them', val(A.page(1), 'l-win') === 'A' && val(C.page(2), 'l-task') === 'B');
  }
  {
    // Each window made its own page for the same day, so each lists the two in its own order. Agreeing on the content has to
    // be enough: if a different order alone counted as a difference, the two windows would write back and forth for ever.
    const net = makeNet(two());
    const A = net.open(), B = net.open();
    const x = A.newPage('2026-11-29'); A.edit(x, 'l-win', 'made in A'); net.tick(1000); A.save();
    const y = B.newPage('2026-11-29'); B.edit(y, 'l-win', 'made in B'); net.tick(1000); B.save();
    let rounds = 0;
    while (net.waiting() && rounds < 30) { await net.deliver(1); await net.advance(10); rounds++; }
    const settled = net.writes(KEY);
    await net.deliver(); await net.advance(10000);
    ok('two windows that each made a page for the same day do not write back and forth', net.waiting() === 0 && rounds < 30 && net.writes(KEY) === settled, 'rounds ' + rounds + ', writes ' + settled + ' -> ' + net.writes(KEY));
    ok('...and both pages are in both windows', [A, B].every((w) => val(w.page(x), 'l-win') === 'made in A' && val(w.page(y), 'l-win') === 'made in B'));
  }
  {
    const net = makeNet(two());
    const A = net.open();
    const n = net.writes(KEY);
    A.edit(1, 'l-win', 'x'); net.tick(1000); A.save();
    A.edit(1, 'l-win', 'xy'); net.tick(1000); A.save();
    ok('one window on its own: each save is one write, as before', net.writes(KEY) === n + 2, n + ' -> ' + net.writes(KEY));
    // the cloud sync in the same window writes the merged list and reloads (ds-firebase-sync.js onAuth): not "another window"
    const merged = net.stored(); merged[1].data['l-task'] = 'from the cloud'; merged[1].mt = net.now();
    A.sandbox.localStorage.setItem(KEY, JSON.stringify(merged)); A.run('loadPages()');
    const m = net.writes(KEY);
    A.edit(1, 'l-win', 'xyz'); net.tick(1000); A.save();
    ok('a save after this window\'s own cloud merge is still one write', net.writes(KEY) === m + 1 && A.guard().behind() === false);
    ok('...and the merged page is still there', val(net.storedPage(2), 'l-task') === 'from the cloud' && val(net.storedPage(1), 'l-win') === 'xyz');
  }
  {
    // Another window signed out and cleared the storage: nothing of theirs to keep, and nothing is reloaded (as before).
    const net = makeNet(two());
    const A = net.open(), B = net.open();
    const draws = B.redraws();
    A.sandbox.localStorage.removeItem(KEY);
    await net.deliver(); await net.advance(5000);
    ok('the stored pages were removed elsewhere: this window is not redrawn and does not write on its own', B.redraws() === draws && net.stored() === null);
    let threw = false;
    try { B.edit(1, 'l-win', 'still here'); B.save(); } catch (_) { threw = true; }
    ok('...and its next save works as it always did', !threw && val(net.storedPage(1), 'l-win') === 'still here');
  }
  {
    // A full phone refuses the merged write: no error escapes, and this window's own save stands.
    let full = false;
    const net = makeNet(two(), { refuse: (k, v, win) => full && k === KEY && win === 1 && v.includes('typed in window A') });
    const A = net.open(), B = net.open();
    A.edit(1, 'l-win', 'typed in window A'); net.tick(1000); A.save();
    full = true;
    let threw = false, wrote = null;
    try { B.edit(2, 'l-task', 'typed in window B'); net.tick(1000); wrote = B.save(); } catch (_) { threw = true; }
    ok('a refused merge write does not throw out of savePages', !threw && wrote === true);
    ok('...and this window\'s own save is what is stored', val(net.storedPage(2), 'l-task') === 'typed in window B');
  }
  {
    const net = makeNet(two());
    const W = net.open({ workoutApp: true });
    ok('the Workout app (no pages in memory) is left alone: the guard does not install', W.guard() && W.guard().on === false && W.run('savePages()') === false);
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

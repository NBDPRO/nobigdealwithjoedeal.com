/**
 * share-photos-2026-12-29.test.js: photos shared from the phone's gallery, and a folder of drone photos, onto a job
 * (flag shareToCrm, off). The real sw.js, dark-features.js and share-photos.js run: the worker against real
 * Request/Response objects and a Cache Storage stand-in shared with the page, the screen against the repo's small DOM.
 *
 * What matters most: a share is never uploaded before a job is picked, never lost without a word, gone after an hour,
 * on sign-out and on an account switch, and with the flag off the screen says so and keeps nothing.
 *
 * Every job and photo is made up. Run: node tests/share-photos-2026-12-29.test.js
 */
'use strict';
const vm = require('vm');
const { read, suite, makeDom, fire, sliceFn } = require('./lib/src-kit');
const { ok, section, done } = suite('Photos shared into the app');
const P = require('../docs/pro/js/share-photos.js');

const ORIGIN = 'https://example.test';
const tick = (n) => new Promise((r) => setTimeout(r, n || 0));
const meters = (a, b) => Math.hypot((a.lat - b.lat) * 111000, (a.lng - b.lng) * 85000);

function cacheStorage(o) {
  const store = new Map(), href = (r) => new URL(typeof r === 'string' ? r : r.url, ORIGIN).href;
  return {
    store,
    has: async (n) => store.has(n), keys: async () => [...store.keys()], delete: async (n) => store.delete(n),
    match: async () => undefined,
    open: async (n) => {
      if (!store.has(n)) store.set(n, new Map());
      const m = store.get(n);
      return {
        put: async (r, res) => { if (o && o.room !== undefined && m.size >= o.room) throw new Error('QuotaExceededError'); m.set(href(r), res); },
        match: async (r) => { const x = m.get(href(r)); return x && x.clone(); },
        keys: async () => [...m.keys()].map((url) => ({ url })), delete: async (r) => m.delete(href(r)), addAll: async () => {},
      };
    },
  };
}
function worker(caches, clock) {
  const on = {}, fetched = [];
  const ctx = { self: { location: { origin: ORIGIN }, navigator: { onLine: true }, addEventListener: (t, f) => { on[t] = f; }, skipWaiting() {}, clients: { claim: async () => {}, matchAll: async () => [] } },
    caches, console, fetch: async (r) => { fetched.push(r); return new Response('net'); }, Response, Request, URL, setTimeout, clearTimeout,
    Date: clock ? Object.assign(function () { return new Date(clock.t); }, { now: () => clock.t }) : Date };
  vm.createContext(ctx);
  vm.runInContext(read('docs/pro/sw.js'), ctx);
  const send = async (req) => { let answer = null; const waits = []; on.fetch({ request: req, respondWith: (p) => { answer = p; }, waitUntil: (p) => waits.push(p) }); const res = answer ? await answer : null; await Promise.all(waits); return res; };
  return { send, on, fetched };
}
const share = (files, path) => {
  const fd = new FormData();
  files.forEach((f) => fd.append('photos', new Blob([f.body || 'x'.repeat(f.size || 10)], { type: f.type === undefined ? 'image/jpeg' : f.type }), f.name));
  return new Request(ORIGIN + (path || '/pro/share-photos'), { method: 'POST', body: fd });
};
const nav = (path) => ({ url: ORIGIN + path, method: 'GET', mode: 'navigate' });

(async () => {
  section('the manifest');
  const man = JSON.parse(read('docs/pro/manifest.json'));
  ok('the app offers itself for pictures only, as a POST inside its own scope', man.share_target.method === 'POST' && man.share_target.enctype === 'multipart/form-data'
    && man.share_target.action.startsWith(man.scope) && man.share_target.params.files.length === 1 && man.share_target.params.files[0].name === 'photos' && man.share_target.params.files[0].accept.join() === 'image/*');

  section('the worker');
  {
    const c = cacheStorage(), clock = { t: 1e12 }, w = worker(c, clock);
    const res = await w.send(share([{ name: 'a b.jpg' }, { name: 'c.heic', type: '' }]));
    ok('a share opens the dashboard on it', res.status === 303 && res.headers.get('location') === ORIGIN + '/pro/dashboard?shared=1', res.headers.get('location'));
    ok('nothing went to the network', w.fetched.length === 0);
    const kept = c.store.get('nbd-shared-v1');
    ok('both pictures are held, with their names', kept.size === 2 && [...kept.values()].map((r) => decodeURIComponent(r.headers.get('x-nbd-name'))).join() === 'a b.jpg,c.heic');
    clock.t += 59 * 60000; await w.send(nav('/pro/dashboard'));
    ok('59 minutes later they are still there', c.store.get('nbd-shared-v1').size === 2);
    await w.send(share([{ name: 'later.jpg' }]));
    ok('a second share joins the first instead of replacing it', c.store.get('nbd-shared-v1').size === 3);
    clock.t += 2 * 60000; await w.send(nav('/pro/login'));
    ok('past the hour, the next page open drops the old ones only', c.store.get('nbd-shared-v1').size === 1);
    clock.t += 61 * 60000; await w.send(nav('/pro/dashboard'));
    ok('and the store itself goes with the last one', !c.store.has('nbd-shared-v1'));
    ok('an empty share says so', (await w.send(share([]))).headers.get('location').endsWith('?shared=none') && !c.store.has('nbd-shared-v1'));
    ok('any other POST is left alone', (await w.send(share([{ name: 'a.jpg' }], '/pro/anything'))) === null);
    ok('a POST to another site is left alone', (await w.send({ url: 'https://other.test/pro/share-photos', method: 'POST', mode: 'navigate' })) === null);
    await w.send(share([{ name: 'x.jpg' }]));
    let p = null; w.on.activate({ waitUntil: (x) => { p = x; } }); await p;
    ok('a new worker taking over keeps a share that is waiting', c.store.has('nbd-shared-v1') && c.store.get('nbd-shared-v1').size === 1);
  }
  {
    const c = cacheStorage({ room: 1 }), w = worker(c);
    const res = await w.send(share([{ name: 'a.jpg' }, { name: 'b.jpg' }]));
    ok('no room: it says failed and half a share is not kept', res.headers.get('location').endsWith('?shared=failed') && c.store.get('nbd-shared-v1').size === 0);
  }

  section('sign-out and account switch');
  {
    const purge = sliceFn(read('docs/pro/js/nbd-auth.js'), 'purgeAccountStorage');
    const gone = [], win = { caches: { delete: async (n) => { gone.push(n); } } };
    const run = new Function('window', 'localStorage', 'NBDAuth', 'return ({' + purge + '}).purgeAccountStorage();');
    run(win, { length: 0, key: () => null, getItem: () => null, removeItem() {}, setItem() {} }, { purgeSmsOutbox: () => 'sms' });
    ok('the sign-out purge drops shared photos', gone.join() === 'nbd-shared-v1', gone);
    ok('and still finishes where there is no Cache Storage', run({}, { length: 0, key: () => null, getItem: () => null, removeItem() {}, setItem() {} }, { purgeSmsOutbox: () => 'sms' }) === 'sms');
    ok('so does the direct clear when the purge could not run', /nbd-shared-v1/.test(sliceFn(read('docs/pro/js/dashboard-bootstrap.module.js'), '_failClosedClear')));
  }

  section('the rules');
  ok('photo types go by the file, then by the name', P.typeOf('a.JPG', '') === 'image/jpeg' && P.typeOf('a.heic', '') === 'image/heic' && P.typeOf('x', 'image/png') === 'image/png' && P.typeOf('a.dng', '') === '' && P.typeOf('a.jpg', 'video/mp4') === '' && P.typeOf('', '') === '' && P.typeOf('a.svg', 'image/svg+xml') === '');
  ok('a photo over the store\'s 15 MB limit says why', P.blocked({ name: 'a.jpg', size: 18 * 1048576 }) === 'Too big: 18 MB, the limit is 15' && P.blocked({ name: 'a.jpg', size: 5e6 }) === '');
  ok('distances read the way people say them', P.far(3) === '10 ft' && P.far(50) === '160 ft' && P.far(2000) === '1.2 mi' && P.far(40000) === '25 mi');
  ok('one stray GPS reading does not move the spot', P.middle([{ lat: 39, lng: -84 }, { lat: 39.0001, lng: -84 }, { lat: 10, lng: 5 }]).lat === 39 && P.middle([null]) === null);
  const leads = [
    { id: 'old', firstName: 'Old', lastName: 'One', address: '1 A St', updatedAt: 1000, lat: 39.2, lng: -84 },
    { id: 'near2', firstName: 'Near', lastName: 'Two', address: '2 B St', lat: 39.004, lng: -84 },
    { id: 'near1', firstName: 'Near', lastName: 'One', address: '3 C St', lat: 39.0001, lng: -84 },
    { id: 'seen', firstName: 'Seen', lastName: 'Lately', address: '4 D St' },
    { id: 'new', firstName: 'New', lastName: 'Lead', address: '5 E St', updatedAt: { seconds: 2e9 } },
    { id: 'gone', firstName: 'Gone', deleted: true, lat: 39, lng: -84 },
    { id: 'zero', firstName: 'Zero', lastName: 'Map', lat: 0, lng: 0 }];
  ok('nearest first, then opened lately, then changed lately; deleted never', P.rankJobs(leads, { near: { lat: 39, lng: -84 }, recent: ['seen'], meters }).map((r) => r.id).join() === 'near1,near2,seen,new,old,zero');
  ok('with no spot it is recent first', P.rankJobs(leads, { recent: ['seen'] }).map((r) => r.id).slice(0, 2).join() === 'seen,new');
  ok('search goes by name or address', P.rankJobs(leads, { text: 'c st' }).map((r) => r.id).join() === 'near1');
  ok('the same file twice is noticed, an undated one is not guessed at', P.onJob({ size: 5, at: 77 }, [{ fileSize: 5, capturedAt: 77 }]) && !P.onJob({ size: 5, at: 0 }, [{ fileSize: 5, capturedAt: 0 }]));

  section('handing photos to the queue');
  {
    let queue = 3; const most = []; let slept = 0;                       // 3 rows of somebody else's already wait here
    const d = { ahead: 5, save: async () => { queue++; most.push(queue); return { queued: true, durable: true }; }, held: async () => {}, waiting: async () => queue, flush: () => { if (queue > 3) queue--; }, online: () => true, sleep: async () => { slept++; }, progress() {} };
    const out = await P.feed(Array.from({ length: 40 }, (_, i) => i), d);
    ok('a folder keeps only a few photos ahead of the upload', out.held === 40 && !out.left.length && Math.max(...most) === 8 && slept > 0, most.join());
    queue = 0; let n = 0;
    const stop = await P.feed([1, 2, 3, 4], Object.assign({}, d, { ahead: 0, save: async () => (++n === 3 ? { queued: false } : { queued: true }) }));
    ok('it stops at the first photo nothing could hold, and says which are left', stop.held === 2 && stop.left.join() === '3,4');
    queue = 9; let saves = 0;
    const stuck = await P.feed([1, 2, 3, 4, 5, 6, 7], Object.assign({}, d, { flush() {}, save: async () => { queue++; saves++; return { queued: true }; } }));
    ok('an upload that never moves does not hang it', stuck.held === 7 && saves === 7);
    const thrown = await P.feed([1], Object.assign({}, d, { ahead: 0, save: async () => { throw new Error('x'); } }));
    ok('a save that throws leaves the photo in the list', thrown.held === 0 && thrown.left.length === 1);
  }

  // ── the screen ──────────────────────────────────────────────────────────
  const SRC = read('docs/pro/js/share-photos.js').replace("import('/pro/js/photo-exif.js?v=1')", 'window.__exif()');
  function page(o) {
    const { document } = makeDom(), ls = Object.assign({ nbd_last_uid: 'u1' }, o.ls), lis = {}, saved = [], opened = [];
    const caches = o.caches || cacheStorage();
    const win = {
      document, caches, _user: o.user === undefined ? { uid: 'u1' } : o.user, _userClaims: o.claims || {}, _leads: o.leads || leads, _leadsLoaded: true,
      location: { search: o.search || '', pathname: '/pro/dashboard', hash: '' }, history: { replaceState: (a, b, u) => { win.__url = u; } }, navigator: { onLine: true },
      localStorage: { getItem: (k) => (k in ls ? ls[k] : null) }, URL: Object.assign(function () {}, { createObjectURL: () => 'blob:x', revokeObjectURL() {} }),
      NBDFlags: { enabled: (n) => n === 'shareToCrm' && !!o.on, isLoaded: () => true }, addEventListener: (t, f) => { (lis[t] = lis[t] || []).push(f); }, removeEventListener() {},
      matchMedia: () => ({ matches: !o.phone }), openCardDetailModal: (id) => opened.push(id), _photoCache: o.photos || {},
      PhotoEngine: { _capture: { haversineMeters: meters }, _generateThumbnail: async () => null, flushUploadQueue() {}, _burst: { saveBurstShot: async (b, id) => { if (o.full && saved.length >= o.full) return { queued: false }; saved.push([b.type, id]); return o.memory ? { queued: true, durable: false } : { queued: true, durable: true }; } } },
      __exif: async () => ({ readPhotoExif: async (b) => JSON.parse(await b.text().catch(() => '{}').then((t) => (t[0] === '{' ? t : '{}'))), exifToPhotoFields: (r) => (r.at ? { capturedAt: r.at, capturedAtSource: 'exif', geoLocation: r.lat ? { lat: r.lat, lng: r.lng } : undefined } : { capturedAtSource: 'device' }) }),
    };
    win.window = win;
    const make = document.createElement; document.createElement = (t) => { const e = make(t); if (t === 'input' && !o.old) e.webkitdirectory = false; return e; };
    vm.runInNewContext(SRC, { window: win, console, setTimeout, clearTimeout, URLSearchParams, Date, Promise, decodeURIComponent });
    const text = () => { const m = document.getElementById('sharePhotosModal'); return m && m.classList.contains('open') ? m.textContent : ''; };
    const press = async (sel) => { const el = document.querySelector(sel); if (!el) throw new Error('no ' + sel); fire({ document }, el, 'click'); await tick(20); };
    return { win, document, caches, saved, opened, text, press };
  }
  const pic = (x) => ({ name: x.name || 'p.jpg', body: JSON.stringify(x), type: x.type });
  async function waiting(files) { const c = cacheStorage(); await worker(c).send(share(files)); return c; }

  section('a share with the switch off');
  {
    const c = await waiting([pic({ at: 5 })]), p = page({ search: '?shared=1&x=2', caches: c });
    await tick(30);
    ok('it says sharing is not turned on and where the photos still are', /isn't turned on yet/.test(p.text()) && /Nothing was added/.test(p.text()) && /still in your gallery/.test(p.text()), p.text());
    ok('the copies are gone and nothing was saved', !c.store.has('nbd-shared-v1') && !p.saved.length);
    ok('the address keeps the rest, without shared', p.win.__url === '/pro/dashboard?x=2');
    ok('no folder button either', p.win.NBDSharePhotos.button('near1') === '');
    const q = page({}); await tick(30);
    ok('nothing waiting: nothing opens', q.text() === '');
  }
  section('a share with the switch on');
  {
    const c = await waiting([pic({ at: 5, lat: 39, lng: -84 }), pic({ name: 'b.heic', type: '', at: 6, lat: 39, lng: -84 }), { name: 'clip.gifx', type: 'image/x-odd' }]);
    const p = page({ on: true, search: '?shared=1', caches: c }); await tick(60);
    const jobs = p.document.querySelectorAll('.sp-job');
    ok('it asks which job, the nearest first, and uploads nothing yet', /Which job/.test(p.text()) && jobs[0].getAttribute('data-sp-id') === 'near1' && /from where these were taken/.test(jobs[0].textContent) && !p.saved.length, p.text());
    ok('no job is picked for them', /Pick a job first/.test(p.text()) && p.document.querySelector('[data-sp="add"]').disabled === true);
    ok('a kind the store refuses is shown as left out', /Not a photo/.test(p.text()));
    await p.press('[data-sp-id="near1"]');
    ok('the button says how many and for whom', p.document.querySelector('[data-sp="add"]').textContent === 'Add 2 photos to Near One');
    await p.press('[data-sp-i="0"]');
    ok('a photo can be left out', p.document.querySelector('[data-sp="add"]').textContent === 'Add 1 photo to Near One');
    await p.press('[data-sp-i="0"]'); await p.press('[data-sp="add"]');
    ok('both go to that job through the queue, each with its real type', JSON.stringify(p.saved) === '[["image/jpeg","near1"],["image/heic","near1"]]', JSON.stringify(p.saved));
    ok('the copies are gone', !c.store.has('nbd-shared-v1'));
    ok('and it says so', /2 photos on Near One's job/.test(p.text()) && /even with no signal/.test(p.text()), p.text());
    await p.press('[data-sp="open"]');
    ok('Open the job opens it', p.opened.join() === 'near1' && p.text() === '');
  }
  {
    const c = await waiting([pic({}), pic({}), pic({})]), p = page({ on: true, search: '?shared=1', caches: c, full: 1 }); await tick(60);
    await p.press('[data-sp-id="seen"]'); await p.press('[data-sp="add"]');
    ok('a full phone: one is in, two stay here and it says so', p.saved.length === 1 && /1 photo added to Seen Lately. 2 photos could not be held yet/.test(p.text()) && c.store.get('nbd-shared-v1').size === 2, p.text());
    ok('the way out now only drops the rest', /Don't add the rest/.test(p.text()));
  }
  {
    const c = await waiting([pic({})]), p = page({ on: true, search: '?shared=1', caches: c, memory: true }); await tick(60);
    await p.press('[data-sp-id="seen"]'); await p.press('[data-sp="add"]');
    ok('a photo held only in memory keeps its shared copy until the hour is up', p.saved.length === 1 && c.store.get('nbd-shared-v1').size === 1);
  }
  {
    const c = await waiting([pic({})]), p = page({ on: true, search: '?shared=1', caches: c }); await tick(60);
    await p.press('[data-sp="drop"]');
    ok('Don\'t add them: closed, and no copy kept', p.text() === '' && !c.store.has('nbd-shared-v1') && !p.saved.length);
  }
  {
    const c = await waiting([pic({})]), p = page({ on: true, search: '?shared=1', caches: c, ls: { nbd_last_uid: 'somebody-else' } }); await tick(300);
    ok('until the account switch has settled, the new login sees nothing', p.text() === '');
    const r = page({ on: true, search: '?shared=1' }); await tick(60);
    ok('photos the switch dropped are not lost without a word', /aren't on this phone any more/.test(r.text()) && /Share them again/.test(r.text()));
    const v = page({ on: true, search: '?shared=1', caches: await waiting([pic({})]), claims: { role: 'viewer' } }); await tick(60);
    ok('a look-only login is told, and nothing is kept', /can't add photos/.test(v.text()) && !v.caches.store.has('nbd-shared-v1'));
    const cut = page({ on: true, caches: await waiting([pic({})]) }); await tick(60);
    ok('a share cut off by a sign-in comes back on the next open', /Which job/.test(cut.text()));
    const no = page({ on: true, search: '?shared=failed' }); await tick(20);
    ok('a share that did not fit says so', /did not fit/.test(no.text()) && /still in your gallery/.test(no.text()));
  }

  section('a folder on a computer');
  {
    const p = page({ on: true, photos: { near1: [{ fileSize: 0, capturedAt: 30 }] } });
    const f = (x) => { const b = new Blob([JSON.stringify(x)], { type: x.type === undefined ? 'image/jpeg' : x.type }); b.name = x.name; return b; };
    const again = f({ name: 'again.jpg', at: 30, lat: 39.0001, lng: -84 }); p.win._photoCache.near1[0].fileSize = again.size;
    ok('the button is there on a computer, not on a phone or an old browser', /From a folder/.test(p.win.NBDSharePhotos.button('near1')) && page({ on: true, phone: true }).win.NBDSharePhotos.button('near1') === '' && page({ on: true, old: true }).win.NBDSharePhotos.button('near1') === '');
    await p.win.NBDSharePhotos.folder('near1', [f({ name: 'far.jpg', at: 10, lat: 39.2, lng: -84 }), f({ name: 'here.jpg', at: 20, lat: 39.0002, lng: -84 }), again, f({ name: 'nogps.jpg', at: 40 }), f({ name: 'raw.dng', type: '' }), f({ name: 'clip.mp4', type: 'video/mp4' }), f({ name: '._here.jpg' })]);
    await tick(20);
    const on = p.document.querySelectorAll('.sp-tile').map((t) => t.getAttribute('aria-label') + (t.classList.contains('on') ? ' [ticked]' : ''));
    ok('newest first; only the new photo near the house is ticked', on.length === 4 && /^nogps.jpg, .*No location in the file$/.test(on[0]) && /^again.jpg.*Already on this job$/.test(on[1]) && /^here.jpg, Dec 31, 1969, 40 ft from the house \[ticked\]$|^here.jpg, Jan 1, 1970, 40 ft from the house \[ticked\]$/.test(on[2]) && /^far.jpg.*14 mi from the house$/.test(on[3]), on.join(' | '));
    ok('what was left out is counted, hidden leftovers are not', /2 other files in the folder left out/.test(p.text()));
    await p.press('[data-sp="add"]');
    ok('only that one goes to this job', JSON.stringify(p.saved) === '[["image/jpeg","near1"]]' && /1 photo on Near One's job/.test(p.text()), p.text());
    await p.press('[data-sp="close"]');
    await p.win.NBDSharePhotos.folder('seen', [f({ name: 'a.jpg', at: 10, lat: 39, lng: -84 })]); await tick(20);
    ok('a job with no spot on the map says so and ticks nothing', /no spot on the map/.test(p.text()) && !p.document.querySelector('.sp-tile.on'));
    await p.win.NBDSharePhotos.folder('seen', [f({ name: 'a.mp4', type: 'video/mp4' })]); await tick(20);
    ok('a folder with no photos says so', /No photos in that folder/.test(p.text()));
    ok('it reads the folder once, by the picker: nothing watches it', !/showDirectoryPicker|FileSystemObserver|setInterval/.test(SRC));
  }

  section('the loader');
  {
    const boot = async (o) => {
      const got = [], toasts = [];
      const w = { addEventListener() {}, location: { search: o.search || '' }, caches: o.waiting === undefined ? undefined : { has: async () => o.waiting }, showToast: (m) => toasts.push(m),
        NBDFlags: { enabled: () => false, isLoaded: () => true }, ScriptLoader: { bundles: {}, loadBundle: async (n) => { got.push(n); if (o.arrives) w.NBDSharePhotos = {}; } } };
      vm.runInNewContext(read('docs/pro/js/dark-features.js'), { window: w, console, Promise });
      await tick(10); return { got: got.join(), toasts };
    };
    ok('every switch off, nothing waiting: nothing is fetched', (await boot({ waiting: false })).got === '');
    ok('an old browser with no Cache Storage: nothing is fetched', (await boot({})).got === '');
    ok('switch off but a share came in: the screen is fetched, to say so', (await boot({ search: '?shared=1', waiting: true, arrives: true })).got === 'sharephotos');
    ok('a share left from before is picked up too', (await boot({ waiting: true, arrives: true })).got === 'sharephotos');
    ok('the screen could not be fetched: a plain word anyway', /waiting on this phone/.test((await boot({ search: '?shared=1', waiting: true })).toasts.join()));
  }
  done();
  process.exit(process.exitCode || 0);   // a page left waiting for its sign-in would hold the process open
})().catch((e) => { console.error(e); process.exit(1); });

/**
 * NBD Pro Service Worker v1.0
 * Offline PWA caching for /pro/. GET only, but for one POST that never leaves
 * the phone (photos shared from the gallery, SHARE_ACTION): writes are never intercepted,
 * queued or replayed here (the CRM's own offline queues live in the pages:
 * Firestore's on-device queue, offline-manager.js, photo-queue-store.js).
 *
 * Caching Strategies:
 * - Same-origin JS/CSS and other assets (network-first, cache fallback)
 * - Map Tiles (cache-first with limit): ESRI / OSM tile hosts, max 500 tiles
 * - Public API (network-first): only the small public GET endpoints in
 *   CACHEABLE_API_PATHS; every other /api/ request goes to the browser
 * - Images (stale-while-revalidate)
 * - Offline app shells (see APP_SHELLS)
 */

const CACHE_VERSIONS = {
  shell: 'nbd-shell-v32', // v32 (2026-10-04, offline safety): assets revalidate with 304s instead of re-downloading every launch, a 4 s timeout falls back to the cached copy, and an OFFLINE navigation is answered from the app-shell cache below. The byte change is what makes browsers install this worker; the name bump makes activate() post SW_UPDATE_AVAILABLE so open pages reload onto it.
  cdn: 'nbd-cdn-v31',     // deliberately NOT bumped: this cache holds the ~4 MB of app JS/CSS. Renaming it would make every phone download all of it again — the cost this version exists to remove. Its entries are revalidated on every load anyway.
  tiles: 'nbd-tiles-v1',
  api: 'nbd-api-v2', // v2 (2026-11-17): v1 stored EVERY same-origin /api/ GET forever (never evicted, a previous user's bodies left on a shared phone); the rename makes activate() delete it. v2 holds only CACHEABLE_API_PATHS.
  images: 'nbd-images-v2',
  // Static HTML shells of the two installed-app pages, stored ONLY at the
  // request of a signed-in page (CACHE_APP_SHELL) and served ONLY to an
  // offline navigation. The shell holds no account data: every customer
  // record comes from Firestore after nbd-auth.js's client-side auth check,
  // which sends a signed-out visitor to login. Kept under synthetic keys
  // (APP_SHELL_KEYS) so the auth-gated-HTML purge in activate() and the
  // online no-cache rule below never apply to — or are weakened by — it.
  appShell: 'nbd-appshell-v1'
};

// Photos shared into the installed app from the phone's gallery (2026-12-29, manifest.json share_target). The share is a POST to
// an address no server answers: this worker keeps the pictures on the phone under SHARED_CACHE and opens the dashboard, where
// js/share-photos.js asks which job they belong to. The manifest cannot know the shareToCrm switch, so with it off that screen
// says so and drops them. Kept as short as possible: gone when they are added or turned down, on sign-out and on an account
// switch (nbd-auth.js purgeAccountStorage), and after SHARED_KEEP_MS at the next page open. Not in CACHE_VERSIONS: nothing here
// serves from it.
const SHARE_ACTION = '/pro/share-photos';
const SHARED_CACHE = 'nbd-shared-v1';
const SHARED_KEEP_MS = 60 * 60 * 1000;

// Offline navigation → which stored shell answers it. Canonical (cleanUrls)
// paths are fetched, because a redirected Response cannot answer a navigation.
const APP_SHELLS = [
  { key: '/pro/__app-shell__/dashboard', src: '/pro/dashboard', paths: ['/pro/dashboard', '/pro/dashboard.html'] },
  { key: '/pro/__app-shell__/customer', src: '/pro/customer', paths: ['/pro/customer', '/pro/customer.html'] },
  // The Daily Success tracker (a public, local-first page: it works signed out). onRequestOnly: the dashboard's "refresh all shells"
  // message must NOT touch it - the tracker's shell is only stored by the tracker itself, on a page that has just loaded its own
  // versioned assets, so the stored HTML and the cached ?v= scripts always come from the same visit (a shell refreshed from another
  // page could point at assets this phone never fetched and the offline open would be dead). marker: the stored page must really
  // be the tracker, not a captive portal's 200.
  { key: '/pro/__app-shell__/daily-success', src: '/pro/daily-success', paths: ['/pro/daily-success', '/pro/daily-success.html', '/pro/daily-success/'], onRequestOnly: true, marker: '<title>Daily Success' },
  // The standalone Workout app (2026-11-16): the Workout Coach on its own page. Same rules as the tracker's shell above, for the same reasons.
  { key: '/pro/__app-shell__/workout', src: '/pro/workout', paths: ['/pro/workout', '/pro/workout.html', '/pro/workout/'], onRequestOnly: true, marker: '<title>Workout' },
];
const APP_SHELL_KEYS = new Set(APP_SHELLS.map((s) => s.key));

// How long a same-origin JS/CSS fetch may take before the cached copy answers.
// One bar of LTE on a roof can hold a request open for a minute; the page's
// boot should not wait on it when a good copy is already on the phone.
const ASSET_NETWORK_TIMEOUT_MS = 4000;

// Auth-gated pages — never cached. A stale shell can render after logout or
// after a policy change, which both leaks state and lets an ex-user see the
// old UI. Every path here falls through to network-first with no cache
// storage on success, and a short offline message on failure.
const NO_CACHE_HTML = new Set([
  '/pro/',
  '/pro/dashboard.html',
  '/pro/customer.html',
  '/pro/vault.html',
  '/pro/login.html',
  '/pro/register.html',
  '/pro/analytics.html',
  '/pro/leaderboard.html',
  '/pro/ask-joe.html',
  '/pro/project-codex.html',
  '/pro/ai-tree.html',
  '/pro/ai-tool-finder.html',
  '/pro/understand.html',
  '/pro/stripe-success.html',
  // GDPR erasure confirmation: hosting rewrite → cloud function. Its
  // response is token-specific and destructive; a cached "already
  // processed" response could leak across users or get replayed.
  '/pro/account-erasure',
  // Homeowner portal: public-by-token HTML shell. The HTML itself
  // isn't sensitive, but we don't want a cached shell outliving a
  // security patch, so treat it the same as other pro pages.
  '/pro/portal.html',
  // Wave 146: customer-facing estimate preview. Same risk profile
  // as portal.html — public-by-token HTML shell that we don't
  // want a cached pre-fix copy of outliving a security patch.
  '/pro/estimate-view.html',
  // The tracker is stored only as an offline app shell (APP_SHELLS); the online page is never kept in the asset caches.
  '/pro/daily-success.html',
  '/pro/workout.html',
]);

function isAuthGatedHTML(url) {
  if (url.origin !== self.location.origin) return false;
  // Firebase Hosting has cleanUrls:true — incoming /foo.html is rewritten
  // to /foo before serving. So the canonical URL the SW intercepts is the
  // no-.html form. Check BOTH forms so the SW recognizes auth-gated HTML
  // whether the URL was requested as /pro/dashboard or /pro/dashboard.html.
  // Without this, /pro/dashboard fell through to handleAssetRequest, which
  // is network-first but caches successful responses — INCLUDING their CSP
  // headers. After a CSP update the SW kept serving the stale-CSP response
  // from cache on every normal reload; only hard-reset (bypasses SW) saw
  // the new CSP. Root cause of "hard reset is the magic key" + the
  // returning "CSP violations" the user kept seeing after PR #409.
  if (NO_CACHE_HTML.has(url.pathname)) return true;
  if (NO_CACHE_HTML.has(url.pathname + '.html')) return true;
  if (url.pathname.startsWith('/admin/')) return true;
  return false;
}

// The only same-origin /api/ GETs this worker keeps for offline use: small,
// public, the same for every visitor. Anything else under /api/ (per-user,
// token-bound, large or streamed) is left to the browser and stored nowhere.
// /api/storm-report (the D2D map's storm layer: public NOAA reports by
// lat/lon, a new key per area) is kept too, so a rep who loses signal still
// sees the storms last loaded there (2026-11-17 review). Every lat/lon is its
// own entry, so the cache is capped at MAX_API_ENTRIES, oldest dropped first.
const CACHEABLE_API_PATHS = new Set([
  '/api/google-reviews',
  '/api/storm-report',
]);
const MAX_API_ENTRIES = 60;

// ─────────────────────────────────────────────────────────
// INSTALL: Precache app shell
// ─────────────────────────────────────────────────────────
self.addEventListener('install', event => {
  // Precache ONLY assets that are never auth-gated: the manifest and the
  // offline fallback page. HTML shells for authenticated pages must never
  // be served from cache — see NO_CACHE_HTML + fetch() handler below.
  event.waitUntil(
    caches.open(CACHE_VERSIONS.shell).then(cache => {
      return cache.addAll([
        '/pro/manifest.json',
        '/offline.html'
      ]).catch(err => {
        console.warn('App shell cache error (non-fatal):', err);
      });
    }).then(() => self.skipWaiting())
  );
});

// ─────────────────────────────────────────────────────────
// ACTIVATE: Clean up old cache versions + purge any cached
// auth-gated HTML that leaked into the caches from prior
// versions of this SW. Old SW versions used to precache
// `/pro/dashboard.html`, `/pro/customer.html`, `/pro/login.html`
// and the `handleAssetRequest` offline fallback could have
// cached other pro pages. We explicitly delete those entries
// now so a logged-out user can never see a stale shell after
// the upgrade.
// ─────────────────────────────────────────────────────────
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    // 1. Delete every cache not in the current version set.
    const cacheNames = await caches.keys();
    await Promise.all(cacheNames.map(name => {
      const isCurrentVersion = Object.values(CACHE_VERSIONS).includes(name) || name === SHARED_CACHE;
      if (!isCurrentVersion) return caches.delete(name);
    }));

    // 2. In every surviving cache, delete any auth-gated HTML that leaked
    //    in before v5 started refusing to store them, and any customer file
    //    stored before 2026-12-31 (isPortalFile).
    for (const cacheName of Object.values(CACHE_VERSIONS)) {
      try {
        const cache = await caches.open(cacheName);
        const requests = await cache.keys();
        await Promise.all(requests.map(req => {
          try {
            const u = new URL(req.url);
            if (cacheName === CACHE_VERSIONS.appShell && APP_SHELL_KEYS.has(u.pathname)) return;
            if (isAuthGatedHTML(u) || isPortalFile(u)) return cache.delete(req);
          } catch (_) { /* ignore */ }
        }));
      } catch (_) { /* ignore */ }
    }

    // 3. Claim the currently-controlled clients so this SW version takes
    //    over immediately, then tell every client to soft-reload. The
    //    dashboard / customer / vault pages ignore the message unless the
    //    URL is in the auth-gated set, so the marketing pages don't flap.
    await self.clients.claim();
    const clientList = await self.clients.matchAll({ includeUncontrolled: true });
    clientList.forEach(client => {
      client.postMessage({
        type: 'SW_UPDATE_AVAILABLE',
        version: CACHE_VERSIONS.shell,
      });
    });
  })());
});

// ─────────────────────────────────────────────────────────
// FETCH: Route requests to appropriate cache/network handler
// ─────────────────────────────────────────────────────────
self.addEventListener('fetch', event => {
  const { request } = event;
  const url = new URL(request.url);

  // Skip non-GET requests (never intercepted, never queued), but for photos shared from the gallery
  if (request.method === 'POST' && url.origin === self.location.origin && url.pathname === SHARE_ACTION) {
    event.respondWith(receiveSharedPhotos(request));
    return;
  }
  if (request.method !== 'GET') {
    return;
  }

  // ─────────────────────────────────────────────────────────
  // INFRA-1 (estimate-remediation-2026-06-09): NEVER intercept top-level
  // navigations. Piping this SW's streamed Brotli fetch() Response into the
  // navigation consumer intermittently STALLS after ~5.7KB (the <head> only,
  // no <body>) — a hard dashboard boot-wedge reproduced live on prod with the
  // v29 SW as the active controller (readyState stuck 'loading', document.body
  // null, renderer unpaintable; unregistering the SW recovered it). The
  // IDENTICAL handler returns the full ~721KB document in ~250ms when consumed
  // via fetch().text(), so the stall is specific to the navigation pipe, not
  // the network or the server. This is the root cause of the long-running
  // "Ctrl+R won't fix it, only Shift+Ctrl+R does" reports.
  //
  // Since the SW no longer sees these navigations, the no-cache guarantee for
  // the pages in NO_CACHE_HTML rests on the HTTP layer: firebase.json sends
  // every one of them except the public /pro/ landing page `no-store` (/pro/dashboard, /pro/vault, /pro/customer,
  // /pro/login, /pro/register, /pro/daily-success, /pro/workout, and the
  // /pro/@(portal|estimate-view|analytics|…) rule added 2026-11-17, which
  // had been going out `public, max-age=300`). /admin/** is no-store too.
  // Sub-resources (JS/CSS network-first, images, tiles, the public API
  // allowlist) still route through this SW below, so PWA/offline behaviour
  // for assets is preserved.
  //
  // Trade-off: an OFFLINE top-level navigation now shows the browser's default
  // offline page instead of /offline.html. Acceptable for an auth-gated CRM
  // that cannot function offline anyway, and far better than a wedged boot.
  // ─────────────────────────────────────────────────────────
  //
  // OFFLINE exception (2026-10-04). When the device itself reports no network,
  // the native navigation can only fail — Jo reopening the installed app on a
  // roof got the browser's error page instead of his CRM, and every edit he
  // had waiting in Firestore's on-phone queue was out of reach. So an offline
  // /pro/ navigation is answered from the stored app shell (a complete cached
  // Response, not the streamed network pipe INFRA-1 is about); online
  // navigations are still never touched. Lie-fi (onLine true, nothing
  // answers) still gets the native path — the price of never re-arming
  // INFRA-1's wedge on a working connection.
  if (request.mode === 'navigate') {
    if (event.waitUntil) event.waitUntil(sweepSharedPhotos(Date.now()));
    if (isDeviceOffline() && url.origin === self.location.origin && url.pathname.startsWith('/pro/')) {
      event.respondWith(handleOfflineNavigation(url));
    }
    return;
  }

  // Skip chrome extensions, external domains out of scope
  if (url.protocol === 'chrome-extension:' || url.origin !== self.location.origin) {
    // Allow cross-origin for CDNs and APIs
    if (isExternalCDN(url)) {
      return event.respondWith(handleCDNRequest(request));
    }
    return;
  }

  // A customer's own photos and papers are checked by the server on every load, so no copy is kept here.
  if (isPortalFile(url)) return;

  // Auth-gated HTML pages: never serve from cache, never store in cache.
  // This prevents logged-out users from seeing stale dashboard/vault shells
  // and kills XSS pivots that rely on cached old code still running after
  // a deploy that patches a sink.
  if (isAuthGatedHTML(url)) {
    event.respondWith(handleAuthGatedHTML(request));
    return;
  }

  // Route based on path/resource type
  if (isMapTile(url)) {
    event.respondWith(handleMapTileRequest(request));
  } else if (isAPIRequest(url)) {
    // Only the public allowlist is cached; every other /api/ GET is left to
    // the browser (no respondWith), so it is never stored by this worker.
    if (CACHEABLE_API_PATHS.has(url.pathname)) {
      event.respondWith(handleAPIRequest(request));
    }
  } else if (isImageRequest(url)) {
    event.respondWith(handleImageRequest(request));
  } else if (isJSorCSS(url)) {
    event.respondWith(handleAssetRequest(request, CACHE_VERSIONS.cdn));
  } else {
    event.respondWith(handleAssetRequest(request, CACHE_VERSIONS.shell));
  }
});

// Network-only handler for auth-gated HTML. If the network is unreachable,
// fall back to the /offline.html page (a static, non-authenticated notice).
// The goal is to make it IMPOSSIBLE for a logged-out user to see a cached
// authenticated shell.
async function handleAuthGatedHTML(request) {
  try {
    const response = await fetch(request, { cache: 'no-store' });
    // Defensive: if the server responds with a redirect to /pro/login.html,
    // honour it; otherwise return the network response unchanged.
    return response;
  } catch (e) {
    const cache = await caches.open(CACHE_VERSIONS.shell);
    const offline = await cache.match('/offline.html');
    return offline || new Response('You are offline. Please reconnect to continue.', {
      status: 503,
      headers: { 'Content-Type': 'text/plain' },
    });
  }
}

// ─────────────────────────────────────────────────────────
// MESSAGE: Handle client messages (skip-waiting, etc)
// ─────────────────────────────────────────────────────────
self.addEventListener('message', event => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
  // A signed-in installed-app page asks for the shells to be (re)stored so a
  // later offline launch has something to open. Only a client of this origin
  // can post here; the shells are the same static files hosting serves to
  // anyone, so no account data is involved.
  // event.data.keys (optional) narrows it to named shells; it only ever SELECTS from APP_SHELLS, it is never used as a URL.
  if (event.data && event.data.type === 'CACHE_APP_SHELL') {
    event.waitUntil(cacheAppShells(Array.isArray(event.data.keys) ? event.data.keys : null));
  }
});

function isDeviceOffline() {
  try { return !!(self.navigator && self.navigator.onLine === false); } catch (_) { return false; }
}

function shellFor(pathname) {
  return APP_SHELLS.find((s) => s.paths.indexOf(pathname) !== -1) || null;
}

async function cacheAppShells(keys) {
  const cache = await caches.open(CACHE_VERSIONS.appShell);
  const wanted = APP_SHELLS.filter((s) => (keys ? keys.indexOf(s.key) !== -1 : !s.onRequestOnly));
  await Promise.all(wanted.map(async (s) => {
    try {
      const res = await fetch(s.src, { cache: 'no-store', credentials: 'same-origin' });
      if (!res.ok || res.redirected) return;
      let text = null;
      if (s.marker) {
        // Only a real HTML page that is the page we asked for is stored; anything else keeps the previous good copy.
        const type = (res.headers && res.headers.get && res.headers.get('Content-Type')) || '';
        if (type.indexOf('text/html') === -1) return;
        text = await res.clone().text();
        if (text.indexOf(s.marker) === -1) return;
      }
      // Re-wrap: a Response that went through a redirect, or that still
      // carries its network body stream, must not answer a later navigation.
      const body = await res.blob();
      await cache.put(s.key, new Response(body, { status: 200, statusText: 'OK', headers: res.headers }));
      if (text) await cacheShellAssets(text);
    } catch (_) { /* offline or quota — keep the previous copy */ }
  }));
}

// The scripts and stylesheets the stored shell loads (2026-11-29). They used to reach the cache only when the page fetched them
// through this worker, and the FIRST visit loads before the worker controls the page: after one online visit an offline open got
// the page and a 503 for every script (it healed on the second online launch). So when a tracker / Workout shell is stored, every
// same-origin <script src> and stylesheet it names, at its exact ?v= URL, is fetched into the asset cache unless it is already
// there, and so are the static imports of its module scripts (the Firebase files the sync module needs), a few levels deep.
// Only a JS or CSS response is kept: a captive portal's HTML is not. Every URL comes from our own page, never from a message.
// The cap is far above what a page names (Daily Success: 93 scripts and stylesheets, plus the Firebase imports) and only stops a
// runaway import walk; a few files are fetched at a time (SHELL_ASSET_POOL), not ~100 round trips one after another on one bar.
const SHELL_ASSET_MAX = 300, SHELL_ASSET_POOL = 6;
function shellAssetRefs(html) {
  const out = [], TAG = /<(script|link)\b[^>]*>/gi;
  let m;
  while ((m = TAG.exec(String(html || '')))) {
    const tag = m[0], kind = m[1].toLowerCase();
    const attr = (n) => { const a = new RegExp('\\s' + n + '\\s*=\\s*"([^"]*)"', 'i').exec(tag); return a ? a[1] : null; };
    const src = kind === 'script' ? attr('src') : (/(^|\s)(stylesheet|modulepreload)(\s|$)/i.test(attr('rel') || '') ? attr('href') : null);
    if (src) out.push({ src, module: kind === 'script' ? /^module$/i.test(attr('type') || '') : /modulepreload/i.test(attr('rel') || '') });
  }
  return out;
}
function moduleImports(js) {
  const out = [], IMP = /(?:^|[;\s}])(?:import|export)\s*(?:[\w*{}\s,$]*?\bfrom\s*)?["']([^"'\s]+)["']/g;
  let m;
  while ((m = IMP.exec(String(js || '')))) out.push(m[1]);
  return out;
}
// import('/literal/path.js') in any script, module or classic. Daily Success's js/cloud-loader.js (a classic script) imports the
// auth check and the sync module this way, only when a sign-in is on the device; those are walked like a module's imports.
function dynamicImports(js) {
  const out = [], DYN = /(?:^|[^\w$.])import\s*\(\s*["']([^"'\s]+)["']\s*\)/g;
  let m;
  while ((m = DYN.exec(String(js || '')))) out.push(m[1]);
  return out;
}
// The font files a stored stylesheet names (2026-12-01). The Workout app's fonts are self-hosted (/assets/css/nbd-fonts-pro.css,
// /assets/fonts/*.woff2), and like the scripts above they reached the cache only when a page fetched them through this worker: the
// first offline open had every font 503 and fell back to system fonts. url(...) inside @font-face, .woff2 / .woff only. A face
// whose unicode-range leaves out basic Latin (the latin-ext subsets: accented letters only) is skipped: the browser fetches it only
// for such a letter, and offline that letter falls back on its own (the Workout app's sheet: 11 files, 224 KB, instead of 370 KB).
function cssFontRefs(css) {
  const out = [], FACE = /@font-face\s*\{([^{}]*)\}/gi, URL_RE = /url\(\s*(["']?)([^"')\s]+)\1\s*\)/gi;
  let f;
  while ((f = FACE.exec(String(css || '')))) {
    const range = /unicode-range\s*:\s*([^;]+)/i.exec(f[1]);
    if (range && !coversBasicLatin(range[1])) continue;
    let m;
    URL_RE.lastIndex = 0;
    while ((m = URL_RE.exec(f[1]))) out.push(m[2]);
  }
  return out;
}
// Does a unicode-range include any of A-Z / a-z (U+0041-007A)? 'U+0000-00FF', 'U+0-FF', 'U+00??' and 'U+0041-005A, U+0061-007A'
// all do; the latin-ext subsets ('U+0100-02BA, ...') do not. A ? is the lowest digit at the start of a range, the highest at its end.
function coversBasicLatin(list) {
  return String(list || '').split(',').some((part) => {
    const m = /^\s*U\+([0-9a-f?]{1,6})(?:-([0-9a-f]{1,6}))?\s*$/i.exec(part);
    if (!m) return false;
    const lo = parseInt(m[1].replace(/\?/g, '0'), 16);
    const hi = parseInt(m[2] || m[1].replace(/\?/g, 'f'), 16);
    return lo <= 0x7a && hi >= 0x41;
  });
}
const SHELL_FONT_MAX = 40;
async function cacheShellAssets(html) {
  const cache = await caches.open(CACHE_VERSIONS.cdn);
  const seen = new Set(), fonts = new Map();
  let fontJob = Promise.resolve();
  let queue = shellAssetRefs(html).map((r) => ({ src: r.src, base: self.location.origin + '/', module: r.module }));
  for (let depth = 0; depth < 4 && queue.length; depth++) {
    const next = [], todo = [];
    for (const r of queue) {
      let u;
      try { u = new URL(r.src, r.base); } catch (_) { continue; }
      if (u.origin !== self.location.origin || !/\.(m?js|css)$/i.test(u.pathname) || seen.has(u.href) || seen.size >= SHELL_ASSET_MAX) continue;
      seen.add(u.href);
      todo.push({ r, u });
    }
    const one = async ({ r, u }) => {
      try {
        let res = await cache.match(u.href);
        if (!res) {
          const net = await fetch(u.href, { cache: 'no-cache', credentials: 'same-origin' });
          const type = (net.headers && net.headers.get && net.headers.get('Content-Type')) || '';
          if (!net.ok || net.redirected || !/javascript|ecmascript|css/i.test(type)) return;
          await cache.put(u.href, net.clone());
          res = net;
        }
        if (/\.m?js$/i.test(u.pathname)) {
          const js = await res.text();
          (r.module ? moduleImports(js) : []).concat(dynamicImports(js)).forEach((src) => next.push({ src, base: u.href, module: true }));
        } else if (/\.css$/i.test(u.pathname)) {
          cssFontRefs(await res.text()).forEach((src) => {
            let f;
            try { f = new URL(src, u.href); } catch (_) { return; }
            if (f.origin === self.location.origin && /\.woff2?$/i.test(f.pathname) && fonts.size < SHELL_FONT_MAX) fonts.set(f.href, f);
          });
        }
      } catch (_) { /* offline or quota: this file comes in on a later visit */ }
    };
    let at = 0;
    const lane = async () => { while (at < todo.length) await one(todo[at++]); };
    await Promise.all(Array.from({ length: Math.min(SHELL_ASSET_POOL, todo.length) }, lane));
    queue = next;
    // The stylesheets are all read at the first level (the deeper levels are module imports): the fonts start now, alongside
    // the rest of the walk, not after it, so a worker stopped early on a slow line has them too.
    if (depth === 0) fontJob = cacheShellFonts([...fonts.keys()]);
  }
  await fontJob;
}
// Font files go where a font request looks offline: the fetch handler sends anything that is not JS, CSS, an image or the API to
// handleAssetRequest(…, CACHE_VERSIONS.shell). Only a font response is kept (a captive portal's HTML page is not), and a file
// already there is not fetched again.
async function cacheShellFonts(hrefs) {
  if (!hrefs.length) return;
  const cache = await caches.open(CACHE_VERSIONS.shell);
  let at = 0;
  const lane = async () => {
    while (at < hrefs.length) {
      const href = hrefs[at++];
      try {
        if (await cache.match(href)) continue;
        const net = await fetch(href, { cache: 'no-cache', credentials: 'same-origin' });
        const type = (net.headers && net.headers.get && net.headers.get('Content-Type')) || '';
        // a font type, or the generic binary type some hosts send for .woff2; never a page (a captive portal answers with HTML)
        if (!net.ok || net.redirected || !/font|woff|application\/octet-stream/i.test(type)) continue;
        await cache.put(href, net);
      } catch (_) { /* offline or quota: the font comes in on a later visit */ }
    }
  };
  await Promise.all(Array.from({ length: Math.min(SHELL_ASSET_POOL, hrefs.length) }, lane));
}

// Holds the shared pictures and opens the dashboard on them. `shared` says how it went: 1, none (nothing came through) or
// failed (the phone had no room; what was half kept is dropped, so a share is all there or not at all).
async function receiveSharedPhotos(request) {
  let how = 'failed';
  const kept = [];
  let cache = null;
  try {
    const at = Date.now();
    await sweepSharedPhotos(at);
    const files = (await request.formData()).getAll('photos').filter((f) => f && typeof f !== 'string' && f.size > 0);
    how = files.length ? 'failed' : 'none';
    if (files.length) cache = await caches.open(SHARED_CACHE);
    for (let i = 0; i < files.length; i++) {
      const key = '/pro/__shared__/' + at + '-' + String(i).padStart(4, '0');
      await cache.put(key, new Response(files[i], { headers: {
        'Content-Type': files[i].type || 'application/octet-stream', 'X-NBD-Name': encodeURIComponent(files[i].name || '') } }));
      kept.push(key);
    }
    if (files.length) how = '1';
  } catch (_) {
    for (const key of kept) { try { await cache.delete(key); } catch (e) { /* best-effort */ } }
  }
  return Response.redirect(self.location.origin + '/pro/dashboard?shared=' + how, 303);
}

// Shared pictures nobody picked a job for within SHARED_KEEP_MS go away. The time is in each key.
async function sweepSharedPhotos(now) {
  try {
    if ((await caches.keys()).indexOf(SHARED_CACHE) === -1) return;
    const cache = await caches.open(SHARED_CACHE);
    let left = 0;
    for (const req of await cache.keys()) {
      const m = /__shared__\/(\d+)-/.exec(req.url);
      if (!m || now - Number(m[1]) > SHARED_KEEP_MS) await cache.delete(req); else left++;
    }
    if (!left) await caches.delete(SHARED_CACHE);
  } catch (_) { /* best-effort: the next page open tries again */ }
}

async function handleOfflineNavigation(url) {
  const s = shellFor(url.pathname);
  if (s) {
    try {
      const cache = await caches.open(CACHE_VERSIONS.appShell);
      const hit = await cache.match(s.key);
      if (hit) return hit;
    } catch (_) { /* fall through */ }
  }
  const shell = await caches.open(CACHE_VERSIONS.shell);
  const offline = await shell.match('/offline.html');
  return offline || new Response('You are offline. Please reconnect to continue.', {
    status: 503,
    headers: { 'Content-Type': 'text/plain' },
  });
}

// ═════════════════════════════════════════════════════════
// HELPER FUNCTIONS
// ═════════════════════════════════════════════════════════

function isExternalCDN(url) {
  // INFRA-2 (2026-06-10): googleapis.com / gstatic.com are deliberately NOT
  // matched here any more. fonts.googleapis.com serves render-blocking CSS —
  // observed live: that stylesheet request entered handleCDNRequest and never
  // settled (the same URL returned 200 in 291ms outside the browser), and a
  // pending render-blocking stylesheet blocks ALL subsequent script execution,
  // so every /pro page on the profile hung at its loading screen with its JS
  // fully fetched. Fonts gain ~nothing from SW caching (the browser HTTP cache
  // handles them), and firestore.googleapis.com channel GETs must never be
  // answered cache-first. Cross-origin requests not matched here get no
  // respondWith() at all — the browser fetches them natively, so a wedged SW
  // can no longer sit between the page and its fonts or Firestore.
  // unpkg/cdnjs/jsdelivr are no longer matched: the third-party libs they used
  // to serve (Leaflet, Font Awesome, jsPDF, ApexCharts, Chart.js) are now
  // vendored same-origin under /assets/vendor/ and handled by the normal
  // same-origin JS/CSS strategy. Only the map-tile CDNs remain here.
  return url.hostname === 'server.arcgisonline.com' ||
         url.hostname === 'tile.openstreetmap.org';
}

function isMapTile(url) {
  // ESRI satellite tiles and OpenStreetMap: tile HOSTS only. A same-origin
  // path that merely contains '/tile' (e.g. a /pro/js/tile-grid.js) is app
  // code and must take the revalidating asset path, never cache-first.
  return url.hostname === 'server.arcgisonline.com' ||
         url.hostname === 'tile.openstreetmap.org';
}

function isAPIRequest(url) {
  // Firestore REST API, Cloud Functions
  return url.hostname.includes('firestore.googleapis.com') ||
         url.hostname.includes('cloudfunctions.net') ||
         url.hostname.includes('firebaseio.com') ||
         url.pathname.includes('/api/');
}

// /portal-file/<link>/...: a file the company can unshare at any moment (functions/portal-files.js).
function isPortalFile(url) {
  return url.origin === self.location.origin && url.pathname.startsWith('/portal-file/');
}

function isImageRequest(url) {
  const path = url.pathname.toLowerCase();
  return /\.(png|jpg|jpeg|gif|webp|svg)$/.test(path);
}

function isJSorCSS(url) {
  const path = url.pathname.toLowerCase();
  return path.endsWith('.js') || path.endsWith('.css');
}

// ─────────────────────────────────────────────────────────
// Wave 124 P0: NETWORK-FIRST for same-origin JS/CSS, with cache
// fallback only when offline.
//
// The previous strategy was stale-while-revalidate — serve cached
// immediately, refresh in background for NEXT load. That's a fine
// performance pattern for static assets on a stable codebase, but
// it CAUSED the user-reported "Ctrl+R doesn't fix it, only
// Shift+Ctrl+R does" bug:
//
//   1. Deploy ships new dashboard.html that calls a new function
//      from crm.js
//   2. User reloads with Ctrl+R
//   3. SW serves NEW dashboard.html (auth-gated, network-first)
//   4. SW serves OLD crm.js from cache (stale-while-revalidate)
//   5. New dashboard.html tries to call function that doesn't
//      exist in old crm.js → silent failure → kanban / map / etc.
//      stuck on loading
//   6. Background refresh updates crm.js for NEXT load — but the
//      current load is already broken
//   7. User does Shift+Ctrl+R, browser bypasses SW entirely,
//      everything fetched fresh, page works again
//
// New behaviour:
//   - Same-origin JS/CSS (our app code): network-first, cache only
//     used when network fails. Guarantees fresh code on every load.
//   - CDN JS/CSS (Leaflet, etc.): unchanged stale-while-revalidate
//     via handleCDNRequest, since CDN libs are version-pinned in
//     the URL itself and never change at the same path.
//
// Trade-off: each Ctrl+R now pays a fetch round-trip per JS file.
// In practice this is ~100-300ms total because HTTP/2 multiplexes
// + most files are tiny + browser-level Cache-Control still applies
// on top of the SW cache. The reliability win is enormous.
//
// Cache fallback is preserved for genuine offline cases — if the
// fetch outright fails (network down, server down), we return the
// cached response so the page can still partially boot.
async function handleAssetRequest(request, cacheName) {
  const cache = await caches.open(cacheName);

  // 2026-10-04: `cache: 'no-cache'`, not 'reload'. 'reload' (Wave 127) told
  // the browser to skip its HTTP cache outright, so every launch of the
  // installed app downloaded every script and stylesheet in full — ~4 MB on
  // a phone, on every open, on one bar of signal. 'no-cache' still always
  // asks the server (fresh code on every load, the Wave 124/127 guarantee),
  // but it sends the ETag (If-None-Match) and an unchanged file comes back as
  // a body-less 304 that the browser fills from its own cache.
  //
  // Bounded: when a cached copy exists and the network has not answered in
  // ASSET_NETWORK_TIMEOUT_MS, the cached copy answers and the fetch carries
  // on in the background to refresh the cache for next time. With no cached
  // copy there is nothing better to give, so we keep waiting.
  const network = fetch(request, { cache: 'no-cache' }).then((response) => {
    if (response.ok) {
      // Update SW cache for offline fallback. Clone before consuming.
      try { cache.put(request, response.clone()); } catch (_) { /* quota */ }
    }
    return response;
  });
  network.catch(() => {});          // handled below; never an unhandled rejection
  let cached;
  try { cached = await cache.match(request); } catch (_) { cached = undefined; }
  if (!cached) {
    try {
      return await network;
    } catch (err) {
      return new Response('Offline — please check connection', { status: 503 });
    }
  }
  let timer;
  const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve(null), ASSET_NETWORK_TIMEOUT_MS); });
  try {
    const winner = await Promise.race([network, timeout]);
    if (winner) return winner;
    return cached;                  // the fetch finishes refreshing the cache on its own
  } catch (err) {
    // Network failed — serve the SW cache so the page degrades instead of
    // hard-crashing offline.
    return cached;
  } finally {
    clearTimeout(timer);
  }
}

// ─────────────────────────────────────────────────────────
// Cache-first for external CDN libraries (Leaflet, etc)
// ─────────────────────────────────────────────────────────
async function handleCDNRequest(request) {
  const cache = await caches.open(CACHE_VERSIONS.cdn);
  const cached = await cache.match(request);

  if (cached) {
    return cached;
  }

  // INFRA-2 (2026-06-10): the network path is timeout-bounded. unpkg/cdnjs
  // serve render-blocking CSS (Leaflet et al.), and a respondWith() promise
  // that never settles blocks all subsequent script execution on the page —
  // the same wedge class as the fonts.googleapis.com hang. A bounded failure
  // degrades to the stale cache or a 503, which a <link rel="stylesheet">
  // treats as a load error and unblocks the parser.
  let timer;
  try {
    const response = await Promise.race([
      fetch(request),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('cdn-fetch-timeout')), 10000);
      })
    ]);
    if (response.ok) {
      // cache.put with the clone — the previous cache.add(request) issued a
      // SECOND network fetch for a response we already had in hand.
      try { cache.put(request, response.clone()); } catch (_) { /* quota */ }
    }
    return response;
  } catch (err) {
    // CDN offline or timed out: try stale cache or fail gracefully
    const staleCache = await caches.match(request);
    return staleCache || new Response('CDN unavailable', { status: 503 });
  } finally {
    clearTimeout(timer);
  }
}

// ─────────────────────────────────────────────────────────
// Cache-first (with limit) for map tiles
// Max 500 tiles, evict oldest when full
// ─────────────────────────────────────────────────────────
async function handleMapTileRequest(request) {
  const cache = await caches.open(CACHE_VERSIONS.tiles);
  const cached = await cache.match(request);

  if (cached) {
    return cached;
  }

  try {
    const response = await fetch(request);
    if (response.ok) {
      // Store with metadata for LRU eviction
      const responseClone = response.clone();
      const tile = {
        url: request.url,
        timestamp: Date.now(),
        response: responseClone
      };

      // Check cache size and evict if needed
      const requests = await cache.keys();
      if (requests.length >= 500) {
        // Get oldest tile (simplistic: just delete first one)
        // In production, could track timestamps in IndexedDB
        const oldest = requests[0];
        await cache.delete(oldest);
      }

      cache.put(request, response.clone());
      return response;
    }
    return response;
  } catch (err) {
    // Tile load failed: return cached or placeholder
    const cached = await cache.match(request);
    return cached || new Response('Tile unavailable', { status: 503 });
  }
}

// ─────────────────────────────────────────────────────────
// Network-first for the public API allowlist (CACHEABLE_API_PATHS, GET only)
// ─────────────────────────────────────────────────────────
// Stored only as a full 200 that is not video: a 206 makes cache.put throw,
// and a media body has no business in this cache.
function isStorableAPIResponse(response) {
  if (!response || response.status !== 200) return false;
  const type = (response.headers && response.headers.get && response.headers.get('Content-Type')) || '';
  return !/^video\//i.test(type);
}

async function handleAPIRequest(request) {
  const cache = await caches.open(CACHE_VERSIONS.api);

  try {
    const response = await fetch(request);
    if (isStorableAPIResponse(response)) {
      const copy = response.clone();
      Promise.resolve().then(() => cache.put(request, copy))
        .then(() => cache.keys())
        .then((keys) => Promise.all(keys.slice(0, Math.max(0, keys.length - MAX_API_ENTRIES)).map((k) => cache.delete(k))))
        .catch(() => { /* quota: keep serving */ });
    }
    return response;
  } catch (err) {
    // Network failed: the stored copy, if there is one.
    let cached;
    try { cached = await cache.match(request); } catch (_) { cached = undefined; }
    if (cached) {
      return cached;
    }

    return new Response(JSON.stringify({
      error: 'Offline',
      message: 'You are offline. Please reconnect to continue.'
    }), {
      status: 503,
      headers: { 'Content-Type': 'application/json' }
    });
  }
}

// ─────────────────────────────────────────────────────────
// Stale-while-revalidate for images
// ─────────────────────────────────────────────────────────
async function handleImageRequest(request) {
  const cache = await caches.open(CACHE_VERSIONS.images);
  const cached = await cache.match(request);

  // Return cached immediately, update in background
  if (cached) {
    // Fire-and-forget update
    fetch(request).then(response => {
      if (response.ok) {
        cache.put(request, response);
      }
    }).catch(() => {});

    return cached;
  }

  // No cache: try network
  try {
    const response = await fetch(request);
    if (response.ok) {
      const responseClone = response.clone();
      cache.put(request, responseClone);
      return response;
    }
    return response;
  } catch (err) {
    // Image offline: return placeholder
    return new Response(
      '<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect fill="#ccc"/></svg>',
      { headers: { 'Content-Type': 'image/svg+xml' } }
    );
  }
}

/**
 * layout-system.js — layout registry + engine in ONE file (the dashboard boot budget
 * allows no extra script tags). Part 1 is the registry and the precedence rule
 * (pure; require()-able). Part 2 is the engine (browser only).
 *
 * ── Part 1: layout registry ───────────────────────────────────────────────
 * the catalogue of CRM layouts and the ONE rule that
 * decides which one a screen shows (2026-10-11, D0 of the style integration).
 *
 * Themes answer "what does it look like"; layouts answer "how is it arranged".
 * The two are independent: a layout only reads theme tokens (--bg --s --s2 --rule
 * --orange --t --m ... and --tap), so any theme works under any layout and the
 * theme engine is untouched.
 *
 * This file is PURE (no DOM, no Firebase) so the precedence rule can be tested
 * in plain Node. layout-engine.js does the I/O: applying the layout, the
 * pre-paint cache, hydrating settings from Firestore, the layoutchange event.
 *
 *   LayoutRegistry.register({ id, name, version, surfaces, tier, script, css, ... })
 *   LayoutRegistry.resolve({ surface, user, company, available }) -> { id, source }
 *
 * Precedence (Jo's rule, same shape as company backgrounds):
 *   locked company layout  >  the user's choice  >  company default  >  classic
 *
 * A layout is only ever picked for a surface it supports (phone | tablet |
 * desktop). "Classic" — today's dashboard, unchanged — supports all three and
 * is the fallback of last resort, so a bad setting can never leave a screen
 * with no layout.
 *
 * Classic script, window.LayoutRegistry, and require()-able for tests.
 */
(function (root) {
  'use strict';

  var SURFACES = ['phone', 'tablet', 'desktop'];
  var TIERS = ['free', 'pro', 'locked'];
  var ID_RE = /^[a-z][a-z0-9-]{0,31}$/;
  var FALLBACK = 'classic';
  // A layout's own per-user state (a bento board, ...) is opaque to the
  // registry but bounded: userSettings docs are read on every boot.
  var MAX_STATE_JSON = 12000;

  var defs = {};   // id -> normalised definition
  var order = [];  // registration order = picker order

  function isId(v) { return typeof v === 'string' && ID_RE.test(v); }
  function str(v, max) { return typeof v === 'string' ? v.slice(0, max) : ''; }

  function normalizeDef(raw) {
    if (!raw || !isId(raw.id)) return null;
    var surfaces = (Array.isArray(raw.surfaces) ? raw.surfaces : SURFACES).filter(function (s) { return SURFACES.indexOf(s) !== -1; });
    if (!surfaces.length) surfaces = SURFACES.slice();
    var supports = raw.supports && typeof raw.supports === 'object' ? raw.supports : {};
    return {
      id: raw.id,
      name: str(raw.name, 40) || raw.id,
      blurb: str(raw.blurb, 160),
      version: typeof raw.version === 'number' ? raw.version : 1,
      surfaces: surfaces,
      tier: TIERS.indexOf(raw.tier) !== -1 ? raw.tier : 'free',
      regions: Array.isArray(raw.regions) ? raw.regions.filter(isId) : [],
      defaultWidgets: raw.defaultWidgets && typeof raw.defaultWidgets === 'object' ? raw.defaultWidgets : {},
      // Lazy assets, paths relative to /pro/. Only the ACTIVE layout loads.
      script: typeof raw.script === 'string' && /^js\/layouts\/[a-z0-9-]+\.js$/.test(raw.script) ? raw.script : null,
      css: typeof raw.css === 'string' && /^css\/layouts\/[a-z0-9-]+\.css$/.test(raw.css) ? raw.css : null,
      // Shared building blocks (js/layouts/kit.js + css/layouts/kit.css) this
      // layout needs BEFORE its own script runs. Loaded once, shared, kept.
      // Any same-origin file under js/ or css/ (Field needs js/qr-code.js and
      // js/review-handoff.js), with an optional ?v=<digits> cache tag. Segments
      // are [a-z0-9-] only, so no protocol, //, .., absolute path or other query.
      needs: {
        script: pathList(raw.needs && raw.needs.script, /^js\/(?:[a-z0-9-]+\/)*[a-z0-9-]+\.js(?:\?v=\d{1,6})?$/),
        css: pathList(raw.needs && raw.needs.css, /^css\/(?:[a-z0-9-]+\/)*[a-z0-9-]+\.css(?:\?v=\d{1,6})?$/),
      },
      supports: {
        wallpaper: supports.wallpaper !== false,
        glass: supports.glass === true,
        sunlight: supports.sunlight === true,
      },
      // A dark layout (2026-11-06, NBD OS phase 0): shown in the picker and
      // resolvable ONLY while this feature flag is on. Classic is never flagged.
      flag: raw.id !== FALLBACK && typeof raw.flag === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(raw.flag) ? raw.flag : null,
      // The company owner's login only (Job Profit, 2026-12-27): it shows what the company pays.
      owner: raw.id !== FALLBACK && raw.owner === true,
    };
  }

  // Whether a flagged layout is switched on. The engine installs the real check
  // (NBDFlags, with a last-known cache so a chosen dark layout doesn't flash
  // Classic before the flags load); until then every flagged layout is off.
  var flagCheck = function () { return false; };
  function setFlagCheck(fn) { flagCheck = typeof fn === 'function' ? fn : function () { return false; }; }
  function flagOn(d) {
    if (!d || !d.flag) return true;
    try { return flagCheck(d.flag) === true; } catch (e) { return false; }
  }

  // Is this login the owner's? true / false, or null while it is not known yet.
  // Offered (picker, Menu, search) only on a true; a false also stops it
  // resolving, even as a company default or lock. On null it may keep its place:
  // the layout itself reads and shows nothing until the answer is true.
  var ownerCheck = function () { return null; };
  function setOwnerCheck(fn) { ownerCheck = typeof fn === 'function' ? fn : function () { return null; }; }
  function ownerIs() { try { return ownerCheck(); } catch (e) { return null; } }

  /**
   * The rule: a solo account, the login the company is keyed by, or role owner / admin
   * (the same test as numbers-data.js isOwner, which also keeps costs owner-only).
   * null when the claims are not this login's real token: a failed read leaves {}.
   */
  function ownerOf(claims, who) {
    var c = claims || {}, r = String(c.role || '');
    if (!who || (c.user_id || c.sub) !== who) return null;
    if (r === 'viewer' || r === 'sales_rep' || r === 'manager') return false;
    return r === 'owner' || r === 'admin' || !c.companyId || c.companyId === who;
  }

  function pathList(v, re) {
    return (Array.isArray(v) ? v : []).filter(function (p) { return typeof p === 'string' && re.test(p); }).slice(0, 6);
  }

  function register(raw) {
    var d = normalizeDef(raw);
    if (!d) return null;
    if (!defs[d.id]) order.push(d.id);
    defs[d.id] = d;
    return d;
  }
  function get(id) { return isId(id) && defs[id] ? defs[id] : null; }
  // list / forSurface are what the picker shows: a flagged layout whose flag
  // is off is left out. listAll is every registered layout (tests, admin tools).
  function listAll() { return order.map(function (id) { return defs[id]; }); }
  function list() { return listAll().filter(function (d) { return flagOn(d) && (!d.owner || ownerIs() === true); }); }
  function forSurface(surface) { return list().filter(function (d) { return d.surfaces.indexOf(surface) !== -1; }); }

  // ── settings shapes ──────────────────────────────────────────────────
  // userSettings/{uid}.layout = { id, byDevice:{phone,tablet,desktop}, layoutState:{<id>:...}, glove, density:{<id>:size} }
  function cleanByDevice(raw) {
    var out = {};
    if (raw && typeof raw === 'object') {
      SURFACES.forEach(function (s) { if (isId(raw[s])) out[s] = raw[s]; });
    }
    return out;
  }
  // Button size per layout (2026-10-16): 'compact' (48px), 'comfortable' (the
  // 56px default) or 'big' (64px, what glove mode gives every layout). Unknown
  // sizes and ids are dropped; at most 12 entries, so the settings doc stays small.
  var DENSITIES = ['compact', 'comfortable', 'big'];
  function cleanDensity(raw) {
    var out = {}, n = 0;
    if (raw && typeof raw === 'object') {
      Object.keys(raw).forEach(function (k) {
        if (n < 12 && isId(k) && DENSITIES.indexOf(raw[k]) !== -1) { out[k] = raw[k]; n++; }
      });
    }
    return out;
  }
  /** The tap size a layout gets: its own choice, else glove ('big'), else the default. */
  function densityFor(user, id) {
    var u = user || {};
    var d = u.density && u.density[id];
    if (DENSITIES.indexOf(d) !== -1) return d;
    return u.glove === true ? 'big' : 'comfortable';
  }
  function normalizeUser(raw) {
    var r = raw && typeof raw === 'object' ? raw : {};
    var state = {};
    if (r.layoutState && typeof r.layoutState === 'object') {
      Object.keys(r.layoutState).forEach(function (k) {
        if (!isId(k)) return;
        var json;
        try { json = JSON.stringify(r.layoutState[k]); } catch (e) { return; }
        if (json && json.length <= MAX_STATE_JSON) state[k] = r.layoutState[k];
      });
    }
    return {
      id: isId(r.id) ? r.id : null,
      byDevice: cleanByDevice(r.byDevice),
      layoutState: state,
      glove: r.glove === true,
      density: cleanDensity(r.density),
    };
  }
  // companies/{companyId}/settings/layout. `defaultWidgets` is the admin's
  // starting arrangement per layout, { <layoutId>: [ ...opaque tiles ] } (the
  // Bento board's new-hire default lives at defaultWidgets.bento). Bounded the
  // way firestore.rules bounds it: <= 8 layouts, each a list of <= 24 tiles.
  // The NBD OS company home (os-phone / os-desk) must be { id, s } items.
  function cleanDefaultWidgets(raw) {
    var out = {};
    if (!raw || typeof raw !== 'object') return out;
    Object.keys(raw).slice(0, 8).forEach(function (k) {
      if (!isId(k) || !Array.isArray(raw[k]) || raw[k].length > 24) return;
      if (/^os-/.test(k) && !raw[k].every(function (t) { return t && isId(t.id) && /^[sml]$/.test(t.s); })) return;
      var json;
      try { json = JSON.stringify(raw[k]); } catch (e) { return; }
      if (json && json.length <= 4000) out[k] = raw[k];
    });
    return out;
  }
  function normalizeCompany(raw) {
    var r = raw && typeof raw === 'object' ? raw : {};
    return {
      defaultWidgets: cleanDefaultWidgets(r.defaultWidgets),
      defaultLayout: isId(r.defaultLayout) ? r.defaultLayout : null,
      defaultByDevice: cleanByDevice(r.defaultByDevice),
      allowed: Array.isArray(r.allowed) ? r.allowed.filter(isId).slice(0, 40) : null,
      locked: r.locked === true,
      homeLocked: r.homeLocked === true,
    };
  }

  // ── the one precedence rule ──────────────────────────────────────────
  // input: { surface, user, company, available(def)->bool }
  // Returns { id, source } where source is one of
  //   'company-lock' | 'company-lock-fallback' | 'user' | 'company-default' | 'classic'
  function resolve(input) {
    var inp = input || {};
    var surface = SURFACES.indexOf(inp.surface) !== -1 ? inp.surface : 'desktop';
    var user = normalizeUser(inp.user);
    var company = normalizeCompany(inp.company);
    var available = typeof inp.available === 'function' ? inp.available : null;

    function usable(id, honourAllowed) {
      var d = get(id);
      if (!d || d.surfaces.indexOf(surface) === -1) return false;
      if (!flagOn(d) || (d.owner && ownerIs() === false)) return false;
      if (available && !available(d)) return false;
      // the company's list is what the TEAM may pick; an owner-only layout is not theirs
      if (honourAllowed && id !== FALLBACK && !d.owner && company.allowed && company.allowed.indexOf(id) === -1) return false;
      return true;
    }

    var companyPick = company.defaultByDevice[surface] || company.defaultLayout;

    if (company.locked) {
      // A lock is a lock: the member's choice is not consulted at all. If the
      // admin's pick cannot show on this screen, the answer is Classic, never
      // "whatever the user had".
      if (companyPick && usable(companyPick, false)) return { id: companyPick, source: 'company-lock' };
      return { id: FALLBACK, source: 'company-lock-fallback' };
    }
    var userPick = user.byDevice[surface] || user.id;
    if (userPick && usable(userPick, true)) return { id: userPick, source: 'user' };
    if (companyPick && usable(companyPick, true)) return { id: companyPick, source: 'company-default' };
    return { id: FALLBACK, source: 'classic' };
  }

  // phone is the app's own mobile breakpoint (768px — what #mobile-nav and the
  // pipeline already key on); tablet is a wider touch screen; the rest desktop.
  function surfaceFor(width, coarsePointer, screenShort) {
    if (width <= 768) return 'phone';
    // a phone on its side (2026-11-14): a touch screen whose SHORT side is phone-sized
    // (screenShort = min(screen.width, screen.height)). Windows on an 844x390 iPhone were
    // unusable. The device's screen, not the viewport: a tablet's keyboard shrinks
    // innerHeight but never its screen, so it can't flip a tablet to phone mid-typing.
    if (coarsePointer && screenShort > 0 && screenShort <= 500 && width <= 1000) return 'phone';
    if (width <= 1180 && coarsePointer) return 'tablet';
    return 'desktop';
  }

  // Today's dashboard, unchanged. No script, no stylesheet: "wrapping" it is
  // simply naming it, so nobody's experience changes unless they choose.
  register({
    id: FALLBACK, name: 'Classic', version: 1,
    blurb: 'The CRM exactly as you know it.',
    surfaces: SURFACES, tier: 'free',
    supports: { wallpaper: true, glass: true, sunlight: false },
  });

  // L08 Field App (D3). Phone and tablet only: it is a shell for the driveway
  // and the roof, so it is never picked for a desktop window (a rep can still
  // PREVIEW it from the picker). Its script, stylesheet and the shared kit load
  // only while it is the active layout.
  register({
    id: 'field', name: 'Field App', version: 1,
    blurb: 'Today\'s stops, big-thumb buttons, a test-square camera and a sunlight mode.',
    surfaces: ['phone', 'tablet'], tier: 'free',
    script: 'js/layouts/field.js', css: 'css/layouts/field.css',
    // qr-code.js + review-handoff.js: the "Job done" review QR (2026-10-16), loaded
    // only with this layout so the dashboard's boot budget does not grow.
    needs: { script: ['js/layouts/kit.js', 'js/qr-code.js?v=1', 'js/review-handoff.js?v=4'], css: ['css/layouts/kit.css', 'css/review-handoff.css?v=2'] },
    supports: { wallpaper: false, glass: false, sunlight: true },
  });

  // L06 Crew Calendar (2026-10-12). Every screen; the week grid scrolls sideways
  // on a phone, where it opens on the Day view.
  register({
    id: 'crew', name: 'Crew Calendar', version: 1,
    blurb: 'Crews as lanes on a week timeline: drag jobs between days and crews, rain days hatched.',
    surfaces: SURFACES, tier: 'free',
    script: 'js/layouts/crew.js', css: 'css/layouts/crew.css',
    needs: { script: ['js/layouts/kit.js'], css: ['css/layouts/kit.css'] },
    supports: { wallpaper: true, glass: false, sunlight: false },
  });

  // L03 Focus Mode (D4). Every screen: it is a queue, not a place. Also the
  // layout a rep can drop into for a calling block.
  register({
    id: 'focus', name: 'Focus Mode', version: 1,
    blurb: 'One lead at a time, already ranked, with a plain reason it is next.',
    surfaces: SURFACES, tier: 'free',
    script: 'js/layouts/focus.js', css: 'css/layouts/focus.css',
    needs: { script: ['js/layouts/kit.js'], css: ['css/layouts/kit.css'] },
    supports: { wallpaper: true, glass: true, sunlight: false },
  });

  // L09 Morning Huddle (2026-12-27). Every screen. The start of the day on one page.
  register({
    id: 'huddle', name: 'Morning Huddle', version: 1,
    blurb: 'Next stop, weather, who needs an answer, jobs not ready and overdue cash on one screen.',
    surfaces: SURFACES, tier: 'free',
    script: 'js/layouts/huddle.js', css: 'css/layouts/huddle.css',
    needs: { script: ['js/layouts/kit.js', 'js/roof-weather.js'], css: ['css/layouts/kit.css'] },
    supports: { wallpaper: false, glass: false, sunlight: true },
  });

  // L17 Kitchen-Table Presentation (2026-12-27). Every screen; made for a tablet or a phone turned to the homeowner.
  register({
    id: 'present', name: 'Kitchen-Table Presentation', version: 1,
    blurb: 'Turn the screen to the homeowner: their photos, packages and prices, with your costs and other customers hidden.',
    surfaces: SURFACES, tier: 'free',
    script: 'js/layouts/present.js', css: 'css/layouts/present.css',
    needs: { script: ['js/layouts/kit.js', 'js/accepted-tier-chip.js?v=5', 'js/roof-systems.js?v=3', 'js/deal-packet.js?v=1', 'js/layouts/present-logic.js'], css: ['css/layouts/kit.css', 'css/layouts/present.css'] },
    supports: { wallpaper: false, glass: false, sunlight: false },
  });

  // L18 Job Profit (2026-12-27). Every screen, the company owner's login only.
  register({
    id: 'profit', name: 'Job Profit', version: 1,
    blurb: 'What each job really kept, which jobs are running over, and which have no costs logged. Owner only.',
    surfaces: SURFACES, tier: 'free', owner: true,
    script: 'js/layouts/profit.js', css: 'css/layouts/profit.css',
    needs: { script: ['js/layouts/kit.js', 'js/job-cost-audit-logic.js?v=4', 'js/margin-floor.js?v=8', 'js/layouts/profit-logic.js'], css: ['css/layouts/kit.css'] },
    supports: { wallpaper: false, glass: false, sunlight: false },
  });

  // L01 Bento Board (D5). A rearrangeable grid of widget tiles on Home, every
  // screen (a phone gets two columns). Wraps the CRM's existing widget modules;
  // its script, stylesheet and the shared kit load only while it is active.
  register({
    id: 'bento', name: 'Bento Board', version: 1,
    blurb: 'Home as a board of tiles you arrange: revenue collected, pipeline, today, hail, tasks, map.',
    surfaces: SURFACES, tier: 'free',
    script: 'js/layouts/bento.js', css: 'css/layouts/bento.css',
    needs: { script: ['js/layouts/kit.js', 'js/layouts/board-logic.js'], css: ['css/layouts/kit.css'] },
    supports: { wallpaper: true, glass: true, sunlight: false },
  });

  // L02 Mission Control (M2). A storm / canvass war room over Home. Every screen
  // (the panels stack under the map on a phone). Its assets - the shared kit, the
  // MapView component, the pure logic and the screen - load only while it is the
  // active layout, so Classic pays nothing.
  register({
    id: 'mission', name: 'Mission Control', version: 1,
    blurb: 'A storm war room: live map with the hail swath, who is in the path, and canvass turfs.',
    surfaces: SURFACES, tier: 'free',
    script: 'js/layouts/mission.js', css: 'css/layouts/mission.css',
    needs: {
      script: ['js/layouts/kit.js', 'js/roof-weather.js', 'js/layouts/mapview.js', 'js/layouts/mission-logic.js', 'js/layouts/routeplan.js', 'js/route-drive.js'],
      css: ['css/layouts/kit.css', 'css/layouts/mapview.css'],
    },
    supports: { wallpaper: false, glass: false, sunlight: false },
  });

  // L04 Island Dock: floating pill + dock over glass islands. Lazy, like the rest.
  register({
    id: 'island', name: 'Island Dock', version: 1,
    blurb: 'No sidebar: a floating nav pill, a bottom dock, and glass islands over your wallpaper.',
    surfaces: SURFACES, tier: 'free',
    script: 'js/layouts/island.js', css: 'css/layouts/island.css',
    needs: { script: ['js/layouts/kit.js'], css: ['css/layouts/kit.css'] },
    supports: { wallpaper: true, glass: true },
  });

  // L05 Triage Inbox (D6): one keyboard-driven list | thread | facts. Every
  // surface (it folds to one pane at a time on a phone).
  register({
    id: 'inbox', name: 'Triage Inbox', version: 1,
    blurb: 'Texts, calls, new leads and nudges in one list, with a reply-by timer.',
    surfaces: SURFACES, tier: 'free',
    script: 'js/layouts/inbox.js', css: 'css/layouts/inbox.css',
    needs: { script: ['js/layouts/kit.js'], css: ['css/layouts/kit.css'] },
    supports: { wallpaper: true, glass: false, sunlight: false },
  });

  // NBD OS (2026-11-06, plan documentation/projects/NBD-OS-PLAN-2026-11-06.md):
  // a desktop with windows on a laptop or tablet, a home screen with an app
  // switcher on a phone. On for everyone (2026-11-07); `osLayout: false` in
  // feature_flags hides it from the picker and stops it resolving.
  register({
    id: 'os', name: 'NBD OS', version: 1,
    blurb: 'Your CRM as an operating system: a desktop with windows on a laptop, a home screen and app switcher on a phone.',
    surfaces: SURFACES, tier: 'free', flag: 'osLayout',
    script: 'js/layouts/os.js', css: 'css/layouts/os.css',
    needs: { script: ['js/os/system-logic.js', 'js/layouts/os-wm-logic.js', 'js/os/home-logic.js', 'js/os/coach-logic.js', 'js/os/home.js', 'js/layouts/board-logic.js'], css: ['css/os/home.css'] },
    supports: { wallpaper: true, glass: true, sunlight: false },
  });

  var api = {
    SURFACES: SURFACES, FALLBACK: FALLBACK, ID_RE: ID_RE, MAX_STATE_JSON: MAX_STATE_JSON,
    register: register, get: get, list: list, listAll: listAll, forSurface: forSurface,
    setFlagCheck: setFlagCheck, flagOn: flagOn, setOwnerCheck: setOwnerCheck, ownerOf: ownerOf,
    normalizeUser: normalizeUser, normalizeCompany: normalizeCompany,
    resolve: resolve, surfaceFor: surfaceFor, isId: isId, densityFor: densityFor, DENSITIES: DENSITIES,
    // test hook: forget everything but Classic
    _reset: function () { defs = {}; order = []; flagCheck = function () { return false; }; ownerCheck = function () { return null; }; register({ id: FALLBACK, name: 'Classic' }); },
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.LayoutRegistry = api;
})(typeof window !== 'undefined' ? window : null);


/* ── Part 2: layout engine ─────────────────────────────────────────────────
 * applies a CRM layout (2026-10-11, D0 of the style
 * integration). The deciding rule lives in layout-registry.js (pure, tested);
 * this file does the I/O around it:
 *
 *   - LayoutEngine.apply(id)       lazy-load that layout's stylesheet + script,
 *                                  stamp <html data-layout>, mount it, and fire
 *                                  `layoutchange` on document (mirrors the
 *                                  `themechange` event the theme engine fires).
 *                                  Never reloads the page or touches lead data.
 *   - settings                     userSettings/{uid}.layout (merge write, the
 *                                  same shape shapeStyle/materialStyle use) and
 *                                  companies/{companyId}/settings/layout (the
 *                                  admin default / lock; members read only).
 *   - pre-paint cache              localStorage `nbd_layout_resolved`, read by
 *                                  layout-preboot.js in <head>, so a chosen
 *                                  layout paints on the first frame.
 *
 * "Classic" is today's dashboard, unchanged: no script, no stylesheet. Nobody's
 * experience changes unless they (or their admin) choose another layout.
 *
 * A lazily-loaded layout script registers its behaviour with
 *   LayoutEngine.implement('field', { mount(ctx), unmount(ctx) })
 * where ctx = { id, surface, root: document.documentElement, def }.
 */(function () {
  'use strict';
  if (typeof window === 'undefined' || window.LayoutEngine) return;
  var R = window.LayoutRegistry;
  if (!R) return;

  var RESOLVED_KEY = 'nbd_layout_resolved';
  var PREFS_KEY = 'nbd_layout_prefs';
  var CSS_ID = 'nbd-layout-css';
  var root = document.documentElement;

  var user = R.normalizeUser(null);
  var company = R.normalizeCompany(null);
  var uid = null;
  var current = { id: null, source: null, surface: null };
  var impls = {};          // id -> { mount, unmount }
  var mounted = null;      // id of the layout whose mount() ran
  var applySeq = 0;
  var hydrated = false;
  var hydrating = null;     // the read in flight (one at a time)
  var retryN = 0, retryT = null;

  // ── surface ──────────────────────────────────────────────────────────
  function coarse() {
    try { return !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches); } catch (e) { return false; }
  }
  function screenShort() {
    var s = window.screen;
    return s && s.width > 0 && s.height > 0 ? Math.min(s.width, s.height) : 0;
  }
  function surface() { return R.surfaceFor(window.innerWidth || 1024, coarse(), screenShort()); }

  // ── tiny storage helpers (storage can throw: private mode, blocked) ──
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function parse(s) { try { return JSON.parse(s); } catch (e) { return null; } }

  // ── asset loading (only the ACTIVE layout loads) ─────────────────────
  function loadCss(def) {
    var existing = document.getElementById(CSS_ID);
    if (!def || !def.css) { if (existing) existing.parentNode.removeChild(existing); return Promise.resolve(); }
    var href = '/pro/' + def.css;
    if (existing && existing.getAttribute('data-layout-css') === def.id) return Promise.resolve();
    return new Promise(function (resolve) {
      var link = document.createElement('link');
      link.rel = 'stylesheet';
      link.id = CSS_ID + '-next';
      link.setAttribute('data-layout-css', def.id);
      link.href = href;
      var done = function () {
        if (existing && existing.parentNode) existing.parentNode.removeChild(existing);
        link.id = CSS_ID;
        resolve();
      };
      link.addEventListener('load', done, { once: true });
      // A missing sheet must never block the switch; the layout just renders
      // with the base styles.
      link.addEventListener('error', done, { once: true });
      document.head.appendChild(link);
    });
  }
  var scriptOnce = {};   // path -> promise (fallback dedupe when ScriptLoader is absent)
  function loadScriptPath(p) {
    var src = '/pro/' + p;
    if (window.ScriptLoader && typeof window.ScriptLoader.load === 'function') {
      return window.ScriptLoader.load(src).catch(function () {});
    }
    if (scriptOnce[p]) return scriptOnce[p];
    scriptOnce[p] = new Promise(function (resolve) {
      var s = document.createElement('script');
      s.src = src; s.defer = true;
      s.onload = function () { resolve(); };
      s.onerror = function () { resolve(); };
      document.head.appendChild(s);
    });
    return scriptOnce[p];
  }
  // needs.script load in order, then the layout's own script.
  function loadScript(def) {
    if (!def) return Promise.resolve();
    var list = ((def.needs && def.needs.script) || []).slice();
    if (def.script && !impls[def.id]) list.push(def.script);
    return list.reduce(function (p, path) { return p.then(function () { return loadScriptPath(path); }); }, Promise.resolve());
  }
  // needs.css: one <link> per path for the page's life (shared between layouts).
  var needsCss = {};
  function loadNeedsCss(def) {
    var list = (def && def.needs && def.needs.css) || [];
    return Promise.all(list.map(function (p) {
      if (needsCss[p]) return needsCss[p];
      needsCss[p] = new Promise(function (resolve) {
        var link = document.createElement('link');
        link.rel = 'stylesheet';
        link.setAttribute('data-layout-needs', p);
        link.href = '/pro/' + p;
        link.addEventListener('load', function () { resolve(); }, { once: true });
        link.addEventListener('error', function () { resolve(); }, { once: true });
        document.head.appendChild(link);
      });
      return needsCss[p];
    }));
  }
  function implement(id, impl) {
    if (!R.isId(id) || !impl || typeof impl !== 'object') return;
    impls[id] = impl;
    // A script that finished loading AFTER apply() already stamped its id
    // still gets mounted.
    if (current.id === id && mounted !== id) mountCurrent();
  }

  function ctxFor(id) {
    return { id: id, surface: current.surface || surface(), root: root, def: R.get(id) };
  }
  function safe(fn, label) {
    try { return fn(); } catch (e) { try { console.warn('[layout] ' + label + ' failed:', e && e.message); } catch (_) {} }
  }
  function unmountMounted() {
    if (mounted && impls[mounted] && typeof impls[mounted].unmount === 'function') {
      var id = mounted;
      safe(function () { impls[id].unmount(ctxFor(id)); }, 'unmount ' + id);
    }
    mounted = null;
  }
  function mountCurrent() {
    var id = current.id;
    if (!id || mounted === id) return;
    var impl = impls[id];
    if (!impl) return;
    mounted = id;
    if (typeof impl.mount === 'function') safe(function () { impl.mount(ctxFor(id)); }, 'mount ' + id);
  }

  var failedOnce = {};
  function noteLoadFailure(def) {
    try { console.warn('[layout] ' + def.id + ' did not load (no implementation after its script); showing Classic'); } catch (_) {}
    if (failedOnce[def.id]) return;
    failedOnce[def.id] = true;
    try {
      if (typeof window.showToast === 'function') {
        window.showToast(def.name + ' didn\'t load, so you\'re on Classic for now. Check your signal and reload to try again.', 'error');
      }
    } catch (_) {}
  }

  // ── apply ────────────────────────────────────────────────────────────
  // opts.source: why this layout (resolve()'s source, or 'preview').
  // Returns a promise of the applied id. A newer apply() supersedes an older
  // one still loading assets (rapid picker clicks never land out of order).
  // A homeowner has the screen (Kitchen-Table Presentation, js/layouts/present.js): until the rep takes it
  // back no other layout goes up, and a failed load is tried again instead of showing Classic's customers.
  function presenting() { return !!(root.classList && root.classList.contains('pz-lock')); }
  function apply(id, opts) {
    var o = opts || {};
    if (presenting()) id = 'present';
    var def = R.get(id) || R.get(R.FALLBACK);
    var seq = ++applySeq;
    var surf = surface();
    return Promise.all([loadCss(def), loadNeedsCss(def), loadScript(def)]).then(function () {
      if (seq !== applySeq) return current.id;
      // The layout has a script, every asset has settled, and still nothing
      // implemented it: the script (or the kit it needs) failed to load. Never
      // leave the screen stamped with a layout that has no behaviour (a dead
      // overlay, or the sidebar hidden with nothing in its place): show
      // Classic, say so once, and try the real pick again on the next boot.
      if (def.id !== R.FALLBACK && def.script && !impls[def.id]) {
        if (presenting()) { setTimeout(refresh, 4000); return current.id; }
        noteLoadFailure(def);
        return apply(R.FALLBACK, { source: 'fallback' });
      }
      var previous = current.id;
      if (previous === def.id && mounted === def.id) {
        current.source = o.source || current.source;
        return def.id;
      }
      if (previous !== def.id) unmountMounted();
      current = { id: def.id, source: o.source || null, surface: surf };
      root.setAttribute('data-layout', def.id);
      applyGlove(def.id);
      mountCurrent();
      if (previous !== def.id) {
        var ev = new CustomEvent('layoutchange', {
          detail: { layout: def.id, previous: previous, surface: surf, source: current.source },
          bubbles: true, cancelable: false,
        });
        document.dispatchEvent(ev);
      }
      return def.id;
    });
  }

  function available() { return true; }   // tier gating arrives with the picker (D2)
  function resolveNow() {
    return R.resolve({ surface: surface(), user: user, company: company, available: available });
  }

  // The map the preboot reads. Only this surface's entry is rewritten, so a
  // phone and a laptop on the same browser profile don't clobber each other.
  function writeResolvedCache(surf, id) {
    var c = parse(lsGet(RESOLVED_KEY)) || {};
    if (c.uid && uid && c.uid !== uid) c = {};
    var by = c.byDevice && typeof c.byDevice === 'object' ? c.byDevice : {};
    by[surf] = id;
    lsSet(RESOLVED_KEY, JSON.stringify({ uid: uid, byDevice: by, glove: user.glove === true, density: user.density || {} }));
  }
  function writePrefsCache() {
    lsSet(PREFS_KEY, JSON.stringify({ uid: uid, user: user, company: company }));
  }
  // <html data-tap>: 'glove' = 64px, 'compact' = 48px, absent = 56px (layout-system.css).
  function applyGlove(id) {
    var d = R.densityFor(user, id || current.id);
    if (d === 'big') root.setAttribute('data-tap', 'glove');
    else if (d === 'compact') root.setAttribute('data-tap', 'compact');
    else root.removeAttribute('data-tap');
  }

  // Resolve from the current inputs and apply. The one entry point every
  // trigger (boot, hydrate, picker, resize) goes through.
  function refresh() {
    var r = resolveNow();
    applyGlove();
    return apply(r.id, { source: r.source }).then(function (id) {
      writeResolvedCache(surface(), id);
      listInSearch();
      return id;
    });
  }

  // ── quick switch (2026-12-26): a layout's Menu and the search box ────
  // The same saved, per-screen-size pick as Settings > Layouts, without the
  // trip there. The customer on screen comes along: a layout may implement
  // customer() -> id and openCustomer(id); one without them keeps the last.
  var carried = null;
  function choices() {
    if (company.locked) return [];
    return R.forSurface(surface()).filter(function (d) {
      return R.flagOn(d) && (d.id === R.FALLBACK || d.owner || !company.allowed || company.allowed.indexOf(d.id) !== -1);
    }).map(function (d) { return { id: d.id, name: d.name, on: d.id === current.id }; });
  }
  function switchTo(id) {
    function say(m, t) { if (typeof window.showToast === 'function') window.showToast(m, t); }
    if (!choices().some(function (c) { return c.id === id; })) {
      say(company.locked ? 'Your company picks the layout, so it can\'t be changed here.' : 'That layout isn\'t available on this screen.', 'info');
      return Promise.resolve(false);
    }
    var from = mounted && impls[mounted];
    var who = from && from.customer ? safe(function () { return from.customer(); }, 'customer') : null;
    if (who) carried = String(who);
    return saveUser({ id: id, device: surface() }).then(function (r) {
      if (r && r.blocked) { say('Your layout settings haven\'t loaded yet, so nothing changed. Check your connection and try again.', 'error'); return false; }
      if (current.id !== id) return false;   // it did not load; apply() has said so
      // the full-screen layouts live on Home
      var v = document.querySelector('.view.active');
      if (id !== R.FALLBACK && v && v.id !== 'view-home' && typeof window.goTo === 'function') window.goTo('home');
      if (carried && impls[id] && impls[id].openCustomer) safe(function () { impls[id].openCustomer(carried); }, 'openCustomer');
      return true;
    });
  }
  function listInSearch() {
    var C = window.NBDCommand;
    if (!C || !C.registerAction) return;
    R.listAll().forEach(function (d) { C.unregisterAction('layout-' + d.id); });
    choices().forEach(function (c) {
      if (!c.on) C.registerAction({ id: 'layout-' + c.id, label: 'Switch to ' + c.name, icon: '🖥️', group: 'Layouts', keywords: 'layout switch screen view mode', run: function () { switchTo(c.id); } });
    });
  }

  // ── settings I/O ─────────────────────────────────────────────────────
  function dbReady() {
    try { return !!(window._user && window._user.uid && window.db && window.doc && window.getDoc); } catch (e) { return false; }
  }
  function companyKey() {
    if (typeof window._resolveCompanyKey === 'function') {
      return Promise.resolve(window._resolveCompanyKey()).catch(function () { return null; });
    }
    var c = window._userClaims;
    return Promise.resolve((c && c.companyId) || (window._user && window._user.uid) || null);
  }
  // A read during a connection cycle can answer from the EMPTY local cache
  // (see my-skin.js, firestore-boot-reads-can-be-fromcache): retry a few times
  // before believing "no settings yet".
  function readDoc(ref, field, n) {
    var run = window.nbdRetryOffline || function (f) { return f(); };
    return Promise.resolve(run(function () { return window.getDoc(ref); })).then(function (snap) {
      var exists = snap && (typeof snap.exists === 'function' ? snap.exists() : !!snap.exists);
      var data = exists && typeof snap.data === 'function' ? (snap.data() || {}) : {};
      var cached = !!(snap && snap.metadata && snap.metadata.fromCache);
      if (cached && !data[field] && n < 4) {
        return new Promise(function (r) { setTimeout(r, 1200); }).then(function () { return readDoc(ref, field, n + 1); });
      }
      return data;
    });
  }

  // Settings could not be read and nothing is cached for this account: ask
  // again with a backoff (2s, 4s ... 60s) and the moment the connection is back.
  var RETRY_MAX = 20;
  function scheduleHydrateRetry() {
    if (retryT || hydrated || retryN >= RETRY_MAX) return;
    var ms = Math.min(60000, 2000 * Math.pow(2, Math.min(retryN, 5)));
    retryN++;
    retryT = setTimeout(function () {
      retryT = null;
      if (!hydrated) hydrate().catch(function (e) { console.warn('[layout] hydrate retry failed:', e && e.message); });
    }, ms);
  }

  function hydrate() {
    if (!dbReady()) return Promise.resolve(false);
    if (hydrating) return hydrating;
    hydrating = hydrateOnce().then(function (ok) { hydrating = null; return ok; }, function (e) { hydrating = null; throw e; });
    return hydrating;
  }
  // The NBD OS home's Daily Success line reads the tracker's snapshot from the
  // doc this read already has: floors met / of, streak state and week % only,
  // never weight, money or the scorecard, and never in the prefs cache.
  var dsLite = null;
  function liteDs(s) {
    if (!s || !s.today) return null;
    var f = Array.isArray(s.today.floors) ? s.today.floors : [], st = s.streak || {};
    var out = { dk: s.today.dk, asOf: s.asOf, met: f.filter(function (x) { return x && x.met === true; }).length, of: f.length,
      warned: st.warned === true, broken: st.broken === true, pct: s.week ? s.week.pct : null };
    if (s.train && typeof s.train === 'object') out.train = s.train;
    return out;
  }
  function hydrateOnce() {
    uid = window._user.uid;
    var cached = parse(lsGet(PREFS_KEY));
    if (cached && cached.uid === uid) {
      user = R.normalizeUser(cached.user);
      company = R.normalizeCompany(cached.company);
    } else if (cached) {
      // another account's cache: forget it before it can influence anything
      user = R.normalizeUser(null); company = R.normalizeCompany(null);
    }
    dsLite = null;
    var userRead = readDoc(window.doc(window.db, 'userSettings', uid), 'layout', 0)
      .then(function (d) { dsLite = liteDs(d.dsSnapshot); return d.layout || null; }, function () { return undefined; });
    var companyRead = companyKey().then(function (key) {
      if (!key) return undefined;
      return readDoc(window.doc(window.db, 'companies', key, 'settings', 'layout'), 'defaultLayout', 0)
        .then(function (d) { return d; }, function () { return undefined; });
    });
    return Promise.all([userRead, companyRead]).then(function (res) {
      // undefined = the read FAILED: keep what the cache said rather than
      // silently dropping a company lock because of a flaky connection.
      var haveCache = !!(cached && cached.uid === uid);
      if (res[0] !== undefined) user = R.normalizeUser(res[0]);
      if (res[1] !== undefined) company = R.normalizeCompany(res[1]);
      if (!haveCache && (res[0] === undefined || res[1] === undefined)) {
        // FAIL CLOSED (audit D14). With no cache, a failed read leaves the
        // company's lock or the rep's own pick unknown: do not mark settings
        // loaded (saveUser holds a layout pick until they are), do not cache
        // half an answer, and ask again. A company answer we did get applies
        // now, so a lock is enforced without waiting for the rep's settings.
        scheduleHydrateRetry();
        return (res[1] !== undefined ? refresh() : Promise.resolve()).then(function () { return false; });
      }
      hydrated = true;
      retryN = 0;
      writePrefsCache();
      // the open layout re-reads what it shows from prefs (the NBD OS company home)
      try { document.dispatchEvent(new CustomEvent('nbd:layout-prefs')); } catch (e) {}
      return refresh().then(function () { return true; });
    });
  }

  // Persist the user's own choice. patch: { id?, device?, glove?, layoutState?, density?:{<id>: size|null} }
  //   device given   -> byDevice[device] = id   (null clears the override)
  //   device omitted -> the desktop choice `id`
  function saveUser(patch) {
    var p = patch || {};
    // A layout PICK before the settings are loaded could step around a company
    // lock nobody has read yet: load them first, and if that fails change
    // nothing ({ saved:false, blocked:true }; the picker says why).
    if ('id' in p && !hydrated) {
      return hydrate().then(function (ok) { return ok; }, function () { return false; }).then(function (ok) {
        return ok && hydrated ? saveUser(p) : { id: current.id, saved: false, blocked: true };
      });
    }
    var next = {
      id: user.id, byDevice: Object.assign({}, user.byDevice),
      layoutState: Object.assign({}, user.layoutState), glove: user.glove,
      density: Object.assign({}, user.density),
    };
    if ('id' in p) {
      if (p.device && R.SURFACES.indexOf(p.device) !== -1) {
        if (p.id) next.byDevice[p.device] = p.id; else delete next.byDevice[p.device];
      } else {
        next.id = p.id || null;
      }
    }
    if ('glove' in p) next.glove = p.glove === true;
    if (p.density && typeof p.density === 'object') {
      Object.keys(p.density).forEach(function (k) { if (p.density[k] == null) delete next.density[k]; else next.density[k] = p.density[k]; });
    }
    // Only the keys this call patched are written (the cache merges them in): a
    // whole-map write from a stale tab put back keys another tab had changed.
    // A key over the per-key budget is dropped here, so neither copy changes.
    var patched = p.layoutState && typeof p.layoutState === 'object' ? R.normalizeUser({ layoutState: p.layoutState }).layoutState : {};
    Object.keys(patched).forEach(function (k) { next.layoutState[k] = patched[k]; });
    user = R.normalizeUser(next);
    writePrefsCache();
    var wrote = Promise.resolve(false);
    try {
      if (uid && window.db && window.doc && window.setDoc) {
        // null (not absent) so a cleared override is cleared in the merged doc.
        var out = { id: user.id, byDevice: {}, glove: user.glove, density: user.density };
        R.SURFACES.forEach(function (s) { out.byDevice[s] = user.byDevice[s] || null; });
        // never an empty map: under merge it would replace the stored layoutState
        Object.keys(patched).forEach(function (k) { (out.layoutState = out.layoutState || {})[k] = user.layoutState[k]; });
        wrote = Promise.resolve(window.setDoc(window.doc(window.db, 'userSettings', uid), { layout: out }, { merge: true }))
          .then(function () { return true; }, function (err) {
            console.warn('[layout] Firestore sync failed:', err && err.message);
            return false;
          });
      }
    } catch (e) {}
    return refresh().then(function (id) { return wrote.then(function (ok) { return { id: id, saved: ok }; }); });
  }

  // Company default / lock (owner or company_admin; firestore.rules is the
  // real gate). Full replace of companies/{key}/settings/layout so a cleared
  // default or a lifted allow-list really goes away. Same normaliser the read
  // path uses, so what is written is exactly what resolve() will see.
  // patch: { defaultLayout, defaultByDevice, allowed (null = all), locked, defaultWidgets, homeLocked }
  function saveCompany(patch) {
    var p = patch || {};
    var next = R.normalizeCompany({
      defaultLayout: 'defaultLayout' in p ? p.defaultLayout : company.defaultLayout,
      defaultByDevice: 'defaultByDevice' in p ? p.defaultByDevice : company.defaultByDevice,
      allowed: 'allowed' in p ? p.allowed : company.allowed,
      locked: 'locked' in p ? p.locked : company.locked,
      defaultWidgets: 'defaultWidgets' in p ? p.defaultWidgets : company.defaultWidgets,
      homeLocked: 'homeLocked' in p ? p.homeLocked : company.homeLocked,
    });
    return companyKey().then(function (key) {
      if (!key || !uid || !window.db || !window.doc || !window.setDoc) return { saved: false };
      var data = { locked: next.locked, defaultByDevice: next.defaultByDevice, updatedBy: uid, updatedAt: new Date().toISOString() };
      if (next.defaultLayout) data.defaultLayout = next.defaultLayout;
      if (next.allowed) data.allowed = next.allowed;
      if (Object.keys(next.defaultWidgets).length) data.defaultWidgets = next.defaultWidgets;
      if (next.homeLocked) data.homeLocked = true;
      return Promise.resolve(window.setDoc(window.doc(window.db, 'companies', key, 'settings', 'layout'), data))
        .then(function () {
          company = next;
          writePrefsCache();
          return refresh().then(function () { return { saved: true }; });
        }, function (err) {
          console.warn('[layout] company layout save failed:', err && err.message);
          return { saved: false };
        });
    });
  }

  // The picker (js/layouts/picker.js + css) loads the first time the Settings >
  // Appearance tab is actually open, so a Classic rep never pays for it.
  // Settings is a <template> the dashboard mounts on navigation, so the panel
  // may not exist at boot: wait for it, then for its tab to be the open one.
  var pickerLoaded = false;
  function watchPicker() {
    if (typeof MutationObserver !== 'function') return;
    function load() {
      if (pickerLoaded) return;
      pickerLoaded = true;
      loadNeedsCss({ needs: { css: ['css/layouts/picker.css'] } });
      loadScriptPath('js/layouts/picker.js');
    }
    function attach(panel) {
      // switchSettingsTab() shows a panel with style.display (the 'dn' class
      // stays on it), so look at what is actually displayed.
      var check = function () {
        if (pickerLoaded) return;
        var shown = false;
        try { shown = getComputedStyle(panel).display !== 'none'; } catch (e) { shown = panel.style.display === 'block'; }
        if (shown) load();
      };
      new MutationObserver(check).observe(panel, { attributes: true, attributeFilter: ['class', 'style'] });
      check();
    }
    var panel = document.getElementById('stab-panel-appearance');
    if (panel) { attach(panel); return; }
    var wait = new MutationObserver(function () {
      var p = document.getElementById('stab-panel-appearance');
      if (!p) return;
      wait.disconnect();
      attach(p);
    });
    wait.observe(document.body || document.documentElement, { childList: true, subtree: true });
  }

  // ── boot ─────────────────────────────────────────────────────────────
  // Layout flags (NBD OS phase 0). Until NBDFlags has loaded, trust the
  // last-known value cached for this account, so a rep on a flagged layout
  // doesn't flash Classic every boot. Once the flags load, the live value wins
  // and the cache is rewritten.
  // ON BY DEFAULT (Joe, 2026-11-07: "completely turn it on live, nothing dark").
  // A flag is on unless feature_flags sets it to exactly false, so writing
  // `osLayout: false` / `osSystemLayer: false` in _default (or one uid's doc)
  // is the kill switch, with no deploy.
  var FLAGS_KEY = 'nbd_layout_flags';
  function flagNames() {
    var out = [SYSTEM_FLAG];
    R.listAll().forEach(function (d) { if (d.flag && out.indexOf(d.flag) === -1) out.push(d.flag); });
    return out;
  }
  function liveFlags() {
    var F = window.NBDFlags;
    return !!(F && typeof F.isLoaded === 'function' && F.isLoaded() && typeof F.enabled === 'function');
  }
  function cachedFlags() {
    var c = parse(lsGet(FLAGS_KEY));
    var who = (window._user && window._user.uid) || null;
    if (!c || typeof c !== 'object' || !c.flags || (who && c.uid && c.uid !== who)) return {};
    return c.flags;
  }
  function isFlagOn(name) {
    if (liveFlags()) return window.NBDFlags.get(name) !== false;
    return cachedFlags()[name] !== false;
  }
  function onFlagsLoaded() {
    if (!liveFlags()) return;
    var flags = {};
    flagNames().forEach(function (n) { flags[n] = window.NBDFlags.get(n) !== false; });
    lsSet(FLAGS_KEY, JSON.stringify({ uid: (window._user && window._user.uid) || null, flags: flags }));
    // A layout switched on or off changes what resolves; re-apply the answer.
    refresh();
    if (flags[SYSTEM_FLAG]) loadSystemLayer();
    // A cache-less first load painted the layer before the flags arrived (boot
    // below); an exact false takes it down (OS-KILLSWITCH-FIRST-LOAD).
    else if (systemLoading) systemLoading.then(function () { var S = window.NBDOS; if (S && typeof S.off === 'function') S.off(); });
  }
  R.setFlagCheck(isFlagOn);
  R.setOwnerCheck(function () { return R.ownerOf(window._userClaims, window._user && window._user.uid); });

  // NBD OS System layer (phase 1): the tray, Control Center, Notification
  // Center and Spotlight entries, over EVERY layout. Lazy (no <script> tag, so
  // the boot budget is untouched) and only while `osSystemLayer` is on. Once
  // loaded it stays for the page's life, unless the flag read after a
  // cache-less first load says false: onFlagsLoaded then takes it down.
  var SYSTEM_FLAG = 'osSystemLayer';
  var systemLoading = null;
  function loadSystemLayer() {
    if (systemLoading) return systemLoading;
    systemLoading = loadNeedsCss({ needs: { css: ['css/os/system.css?v=6'] } })
      .then(function () { return loadScriptPath('js/os/system-logic.js'); })
      .then(function () { return loadScriptPath('js/os/system.js?v=4'); });
    return systemLoading;
  }

  function boot() {
    watchPicker();
    window.addEventListener('nbd:flags-loaded', onFlagsLoaded);
    if (liveFlags()) onFlagsLoaded();
    // on unless last known off: paint the tray without waiting for the flag read
    else if (cachedFlags()[SYSTEM_FLAG] !== false) loadSystemLayer();
    window.addEventListener('online', function () {
      if (hydrated || !dbReady()) return;
      if (retryT) { clearTimeout(retryT); retryT = null; }
      retryN = 0;
      hydrate().catch(function (e) { console.warn('[layout] hydrate failed:', e && e.message); });
    });
    var tries = 0;
    (function poll() {
      if (dbReady()) { hydrate().catch(function (e) { console.warn('[layout] hydrate failed:', e && e.message); }); return; }
      // auth + Firestore can take a while on a cold phone / slow link: poll
      // for a full minute (cheap: four property reads every half second).
      if (++tries <= 120) setTimeout(poll, 500);
    })();
    // Rotating a tablet or resizing across the phone breakpoint re-resolves.
    // Debounced; only acts when the SURFACE actually changed.
    var t = null;
    window.addEventListener('resize', function () {
      clearTimeout(t);
      t = setTimeout(function () { if (current.surface && surface() !== current.surface) refresh(); }, 200);
    });
    // First paint of the engine: honour what the preboot stamped, Classic otherwise.
    var stamped = root.getAttribute('data-layout');
    var id = stamped && R.get(stamped) && R.flagOn(R.get(stamped)) ? stamped : R.FALLBACK;
    apply(id, { source: 'cache' });
  }

  window.LayoutEngine = {
    apply: apply, refresh: refresh, implement: implement, saveUser: saveUser, saveCompany: saveCompany,
    choices: choices, switchTo: switchTo,
    surface: surface, resolve: resolveNow, hydrate: hydrate,
    current: function () { return { id: current.id, source: current.source, surface: current.surface }; },
    prefs: function () { return { user: user, company: company, hydrated: hydrated, uid: uid }; },
    ds: function () { return dsLite; },
    // picker hook (D2): admin default read by the company settings UI
    _setCompany: function (c) { company = R.normalizeCompany(c); writePrefsCache(); return refresh(); },
  };

  // Boot on DOMContentLoaded, not when this file runs. It is a deferred tag in
  // the MIDDLE of the deferred list, so at run time readyState is already
  // 'interactive' and the scripts after it (pixel-mode.js, the visit-recorder
  // launcher, ...) have not run yet; DOMContentLoaded fires only after every
  // deferred script, so a layout mounts into a page that is all there. `load`
  // is a backstop for a late injection that missed DOMContentLoaded.
  var booted = false;
  function bootOnce() { if (booted) return; booted = true; boot(); }
  if (document.readyState === 'complete') bootOnce();
  else {
    document.addEventListener('DOMContentLoaded', bootOnce, { once: true });
    window.addEventListener('load', bootOnce, { once: true });
  }
})();

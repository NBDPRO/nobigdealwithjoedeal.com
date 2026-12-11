/**
 * tests/lead-wait-ui-2026-12-10.test.js - the lead wait timer on screen (docs/pro/js/lead-wait.js, window.NBDLeadWaitUI).
 * Its words and numbers come from docs/pro/js/lead-wait-logic.js, which tests/lead-wait-logic-2026-12-10.test.js covers.
 *
 *   - a chip on a new lead's card: the kanban card, the desktop list row and the phone list card, never a job's card
 *   - painting twice changes nothing; a board drawn again gets its chips back with no event; the chip moves with the clock
 *   - feature_flags leadWait === false takes every chip and the sidebar count away
 *   - the sidebar count on Call Center: the leads past the reply limit, hidden at 0 and for a viewer
 *   - NBDLeadWaitUI.nextSteps(rows): the "Uncontacted > N min" split the Call Center's Next steps tab prints
 *   - the REAL Call Center view, run in a vm: the heading, the late rows above the note, and the very same bytes as
 *     before this feature when the module is absent, off, or throws
 *   - home-strips.js registers the lazy bundle and asks for it; the Call Center asks again by name
 *   - the reply clock setting: who may open it, what it refuses, the ONE save through _saveCompanyProfile, and the
 *     tenant checks around that save
 *   - the minute tick draws the list again only when the overdue set changed, never under a recording or a focused field
 *   - nothing is sent and no lead is written (spies, with a positive control)
 * Everything runs on a FAKED clock (noon in New York, Thursday 2026-12-10) and the small fake DOM in tests/lib. The
 * machine's own zone is set to Auckland so a zone slip cannot hide.
 *
 * Run: node tests/lead-wait-ui-2026-12-10.test.js
 */
'use strict';
process.env.TZ = 'Pacific/Auckland';

const vm = require('vm');
const assert = require('assert');
const K = require('./lib/src-kit');
const LW = require('../docs/pro/js/lead-wait-logic.js');

const P = {
  sw: 'docs/pro/js/schedule-window.js',
  logic: 'docs/pro/js/lead-wait-logic.js',
  ui: 'docs/pro/js/lead-wait.js',
  css: 'docs/pro/css/lead-wait.css',
  view: 'docs/pro/js/call-center-view.js',
  strips: 'docs/pro/js/home-strips.js',
};
const VIEW_DEPS = ['docs/pro/js/call-center-filters-logic.js', 'docs/pro/js/call-center-loop-logic.js', 'docs/pro/js/next-step-logic.js', 'docs/pro/js/next-step-actions.js'];
const BUNDLE = ['css/lead-wait.css?v=1', 'js/lead-wait-logic.js?v=1', 'js/lead-wait.js?v=1'];

const NOW = Date.parse('2026-12-10T17:00:00Z');   // Thursday, noon in New York
const MIN = 60000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const ET = 'America/New_York';

const S = K.suite('lead wait on screen: chips, the sidebar count, the Call Center group, the reply clock setting');
const ok = S.ok;
async function block(title, fn) {
  S.section(title);
  try { await fn(); } catch (e) { ok(title + ' (this group stopped early)', false, (e && e.stack) || e); }
}
const same = (a, b) => { try { assert.deepStrictEqual(a, b); return true; } catch (_) { return false; } };
const flush = async (n) => { for (let i = 0; i < (n || 5); i++) await new Promise((r) => setImmediate(r)); };
const stray = [];
process.on('unhandledRejection', (e) => stray.push(e));

// ── the Next steps branch of renderList as it stood before this feature (main at 535a6ae) ─────────────────────────
// The suite runs the view once as it is and once with this branch put back, and compares the bytes the two draw.
const BRANCH_OPEN = "    else if (state.filter === 'nextsteps' && nextOn()) {\n";
const BRANCH_CLOSE = '      shownN = Math.min(nextRows.length, NEXT_MAX);\n    }\n';
const MAIN_BRANCH = String.raw`    else if (state.filter === 'nextsteps' && nextOn()) {
      var tdy = todayYmd();
      body = nextRows.length ? '<div class="cc-empty cc-rescue-note">Everyone with a next step, most pressing first. Each button opens the CRM\'s own screen; nothing is sent until you confirm it.</div>' +
        nextRows.slice(0, NEXT_MAX).map(function (r) { return nextRowHtml(r, tdy); }).join('') +
        (nextRows.length > NEXT_MAX ? '<div class="cc-empty">Showing the top ' + NEXT_MAX + ' of ' + nextRows.length + '. Search to find someone else.</div>' : '')
        : '<div class="cc-empty">' + (state.q ? 'No one matches.' : 'No next steps right now. Every customer is either waiting on a date you set or has nothing due.') + '</div>';
      shownN = Math.min(nextRows.length, NEXT_MAX);
    }
`;
let mainViewText = null;
function mainView() {
  if (mainViewText) return mainViewText;
  const viewNow = K.read(P.view);
  const cutFrom = viewNow.indexOf(BRANCH_OPEN);
  const cutTo = viewNow.indexOf(BRANCH_CLOSE, cutFrom);
  if (cutFrom < 0 || cutTo < 0 || viewNow.indexOf(BRANCH_OPEN, cutFrom + 1) !== -1) throw new Error('the Next steps branch of renderList was not found exactly once');
  mainViewText = viewNow.slice(0, cutFrom) + MAIN_BRANCH + viewNow.slice(cutTo + BRANCH_CLOSE.length);
  return mainViewText;
}

// ── fixtures ─────────────────────────────────────────────────────────────────────────────────────────────────
// Every lead is new. At noon: W1 has waited 6 minutes, L1 42 and L2 180 (both past the 15-minute limit), A1 was
// answered 4 minutes in, SNZ is late but snoozed, OLD is past the 30-day window and IMP was imported (never timed).
function leadSet(now) {
  const n = now || NOW;
  return [
    { id: 'W1', firstName: 'Wes', lastName: 'Waiting', stage: 'new', createdAt: n - 6 * MIN, phone: '(513) 555-0101' },
    { id: 'L1', firstName: 'Lee', lastName: 'Late', stage: 'new', createdAt: n - 42 * MIN, phone: '(513) 555-0102' },
    { id: 'L2', firstName: 'Lou', lastName: 'Later', stage: 'new', createdAt: n - 180 * MIN, phone: '(513) 555-0103' },
    { id: 'A1', firstName: 'Ann', lastName: 'Answered', stage: 'new', createdAt: n - 120 * MIN, firstRespondedAt: n - 116 * MIN, phone: '(513) 555-0104' },
    { id: 'SNZ', firstName: 'Sam', lastName: 'Snoozed', stage: 'new', createdAt: n - 60 * MIN, snoozedUntil: n + DAY, phone: '(513) 555-0105' },
    { id: 'OLD', firstName: 'Olga', lastName: 'Old', stage: 'new', createdAt: n - 40 * DAY, phone: '(513) 555-0106' },
    { id: 'IMP', firstName: 'Ira', lastName: 'Imported', stage: 'new', createdAt: n - 30 * MIN, meter: 'import', phone: '(513) 555-0107' },
  ];
}
const PAT = () => ({ id: 'PAT', firstName: 'Pat', lastName: 'Lee', stage: 'new', createdAt: NOW - 50 * MIN, phone: '(513) 555-0201' });
const patCall = () => ({ id: 'c_cb', userId: 'U', companyId: 'U', bucket: 'customer', direction: 'inbound', status: 'noted', startedAtMs: NOW - 2 * HOUR, durationSec: 100, promises: [], summary: 'sum', leadId: 'PAT', phoneDigits: '5135550201', nextStep: { action: 'call_back', why: 'Asked for a call back.', by: '2026-12-10' } });
/** What the pure module says a lead's chip is: the suite never restates its arithmetic. */
function said(lead, leads, extra) {
  const e = extra || {};
  return LW.chip(lead, { nowMs: e.now || NOW, cfg: LW.config(e.profile || {}), tz: e.tz || ET, calls: LW.callBook(e.rows || [], leads) });
}

// ── the page: the sidebar entry, a kanban board, the desktop list, the phone list and the Call Center's mount ─────────────
const CARD_IDS = ['W1', 'L1', 'L2', 'A1', 'SNZ', 'OLD', 'IMP', 'ZZZ'];
const NAV = '<div class="sidebar"><div class="ni" role="button" tabindex="0" data-action="goTo" data-target="calls" id="nav-calls"><span class="ni-icon">c</span>Call Center<span class="nbadge dn" id="callsNavBadge"></span></div></div>';
const jobAttr = (job) => (job ? ' data-job-id="' + job + '"' : '');
const kCard = (id, job) => '<div class="k-card nbd-kc-main" draggable="true" data-id="' + id + '"' + jobAttr(job) + ' data-action="card-click"><div class="kc-name">' + id + '</div><div class="kc-tags"><span class="kc-tag">Roof</span></div></div>';
const listRow = (id, job) => '<tr class="crm-list-row" data-id="' + id + '"><td class="cl-name"><a href="/pro/customer?id=' + id + '">' + id + '</a><div class="cl-addr">1 Elm St</div></td>' +
  '<td class="cl-stage"><select class="cl-stage-select" data-id="' + id + '"' + jobAttr(job) + ' aria-label="Stage"></select></td></tr>';
const phoneCard = (id, job) => '<div class="cl-card" data-id="' + id + '"' + jobAttr(job) + ' data-phone="5135550101" data-stage="new"><div class="cl-card-top"><a class="cl-card-name" href="/pro/customer">' + id + '</a></div>' +
  '<div class="cl-card-meta"><select class="cl-stage-select" data-id="' + id + '"' + jobAttr(job) + ' aria-label="Stage"></select></div></div>';
const boardHtml = (ids) => ids.map((i) => kCard(i)).join('') + kCard('L1', 'J1');
function pageHtml(ids, nav) {
  return (nav === false ? '' : NAV) +
    '<div class="view" id="view-crm"><div id="board">' + boardHtml(ids) + '</div>' +
    '<table id="list"><tbody>' + ids.map((i) => listRow(i)).join('') + listRow('L1', 'J1') + '</tbody></table>' +
    '<div id="cards">' + ids.map((i) => phoneCard(i)).join('') + phoneCard('L1', 'J1') + '</div></div>' +
    '<div class="view active" id="view-calls"><div class="view-scroll"></div></div>';
}
const CARD = { board: '.k-card', list: 'tr.crm-list-row', cards: '.cl-card' };
const HOME = { board: '.kc-tags', list: 'td.cl-name', cards: '.cl-card-meta' };
const SURFACES = ['board', 'list', 'cards'];
function cardEl(t, where, id, job) {
  const all = t.d.querySelectorAll('#' + where + ' ' + CARD[where] + '[data-id="' + id + '"]');
  const isJob = (e) => e.hasAttribute('data-job-id') || !!e.querySelector('.cl-stage-select[data-job-id]');
  return all.filter((e) => isJob(e) === !!job)[0] || null;
}
const chipsIn = (el) => (el ? el.querySelectorAll('[data-lw-chip]') : []);
function chipOn(t, where, id, job) { const list = chipsIn(cardEl(t, where, id, job)); return list.length === 1 ? list[0] : null; }
const allChips = (t) => t.d.querySelectorAll('[data-lw-chip]');
/** What a sighted rep reads on a chip: its text without the part that is only for a screen reader (the .lw-sr span). */
const words = (el) => (el ? el.children.filter((c) => !c.attrs || String(c.className).split(/\s+/).indexOf('lw-sr') === -1).map((c) => c.textContent).join('') : null);
const pillOf = (t) => t.d.querySelector('#nav-calls .lw-nav');
const pillShows = (t) => { const p = pillOf(t); return p && p.hidden !== true ? p.textContent : null; };

/** Count every write the fake DOM takes, and mark the page dirty on the ones a childList observer would hear. */
function instrument(dom, log, page) {
  const proto = dom.El.prototype;
  ['appendChild', 'insertBefore', 'removeChild', 'replaceChild', 'remove'].forEach((m) => {
    const orig = proto[m];
    proto[m] = function () { log.push(m); page.dirty = true; return orig.apply(this, arguments); };
  });
  ['setAttribute', 'removeAttribute', 'toggleAttribute'].forEach((m) => {
    const orig = proto[m];
    proto[m] = function () { log.push(m + ' ' + arguments[0]); return orig.apply(this, arguments); };
  });
  ['textContent', 'innerHTML'].forEach((k) => {
    const d0 = Object.getOwnPropertyDescriptor(proto, k);
    Object.defineProperty(proto, k, { configurable: true, get: d0.get, set(v) { log.push(k); page.dirty = true; d0.set.call(this, v); } });
  });
  // className and hidden are plain fields on the fake element; as accessors they count too
  Object.defineProperty(proto, 'className', { configurable: true, get() { return this._cls === undefined ? '' : this._cls; }, set(v) { log.push('className'); this._cls = String(v); } });
  Object.defineProperty(proto, 'hidden', { configurable: true, get() { return this._hid === true; }, set(v) { log.push('hidden'); this._hid = !!v; } });
}

/** A ScriptLoader that runs a bundle's docs/pro files in the window, the way the real one does, a promise later. */
function makeLoader(getCtx) {
  const SL = { bundles: {}, calls: [], ran: [], failNext: 0, dropOnce: [], done: new Set() };
  SL.loadBundle = function (name) {
    SL.calls.push(name);
    const list = SL.bundles[name];
    if (!list) return Promise.resolve();
    if (SL.failNext > 0) { SL.failNext--; return Promise.resolve(); }   // a fetch that never arrived: it resolves, nothing ran
    return Promise.resolve().then(() => {
      list.forEach((entry) => {
        const lost = SL.dropOnce.indexOf(entry);
        if (lost !== -1) { SL.dropOnce.splice(lost, 1); return; }   // this one request never arrived; the loader still resolves, the others ran
        if (SL.done.has(entry)) return;                              // the real loader never runs a file it already holds
        SL.done.add(entry);
        const file = 'docs/pro/' + String(entry).replace(/\?.*$/, '');
        SL.ran.push(entry);
        if (file.slice(-3) === '.js') vm.runInContext(K.read(file), getCtx(), { filename: file });
      });
    });
  };
  SL.load = function (src) { SL.calls.push(src); return Promise.resolve(); };
  return SL;
}

/**
 * One window. opts: now, leads (array or factory), leadsLoaded, claims (null = not loaded yet), user, profile,
 * profileLoaded, company (the loaded company), zone (a fixed zone; by default the profile's own `zone`, else Eastern),
 * flag (feature_flags leadWait), noFlags, compact, cards, nav, lastRows, calls (phone_calls rows the view loads),
 * view (load the real Call Center), reference (with main's Next steps branch), sw / logic / ui (false = leave that
 * file out), loader (a ScriptLoader stub), saveMode ('ok' | 'noop' | 'denied' | 'offline').
 */
function boot(opts) {
  const o = opts || {};
  const now = o.now || NOW;
  const dom = K.makeDom();
  const d = dom.document;
  const log = [], page = { dirty: false };
  instrument(dom, log, page);
  d.body.innerHTML = pageHtml(o.cards || CARD_IDS, o.nav);
  const mount = d.querySelector('#view-calls .view-scroll');
  const htmlDesc = Object.getOwnPropertyDescriptor(dom.El.prototype, 'innerHTML');
  const drawn = [];
  Object.defineProperty(mount, 'innerHTML', { configurable: true, get() { return htmlDesc.get.call(this); }, set(v) { drawn.push(String(v)); htmlDesc.set.call(this, v); } });

  const clock = K.fakeClock(now);
  const frames = [], observers = [], waits = [], everies = [];
  class FakeObserver {
    constructor(cb) { this.cb = cb; }
    observe(target, init) { this.target = target; this.init = init; observers.push(this); }
    disconnect() { const i = observers.indexOf(this); if (i >= 0) observers.splice(i, 1); }
    takeRecords() { return []; }
  }
  const winL = {};
  const sp = {
    fetch: K.spy(async () => ({ ok: true, json: async () => ({}) })), beacon: K.spy(() => true), callable: K.spy(),
    update: K.spy(async () => {}), set: K.spy(async () => {}), toast: K.spy(), badge: K.spy(async () => {}), notify: K.spy(), audio: K.spy(), sender: K.spy(),
    open: K.spy(() => null), nav: K.spy(), clip: K.spy(async () => {}),
  };
  const leads = typeof o.leads === 'function' ? o.leads() : (o.leads || leadSet(now));
  const rowsDb = { phone_text_days: [], phone_calls: o.calls || [] };
  const co = { company: 'company' in o ? o.company : 'U', mode: o.saveMode || 'ok', saves: [], writes: [], asks: 0, zoneAsks: [] };
  const flags = { leadWait: o.flag, callCenterCompact: !!o.compact };
  const clone = (v) => JSON.parse(JSON.stringify(v));
  let ctx = null;
  const g = {
    document: d, Date: clock.Date, Promise, URLSearchParams,
    setTimeout: (fn, ms) => { waits.push(ms); return clock.setTimeout(fn, ms); }, clearTimeout: clock.clearTimeout,
    setInterval: (fn, ms) => { everies.push(ms); return clock.setInterval(fn, ms); }, clearInterval: clock.clearInterval,
    requestAnimationFrame: (fn) => { frames.push(fn); return frames.length; },
    MutationObserver: FakeObserver,
    addEventListener(type, fn) { (winL[type] = winL[type] || []).push(fn); },
    removeEventListener(type, fn) { winL[type] = (winL[type] || []).filter((x) => x !== fn); },
    dispatchEvent(ev) { (winL[ev.type] || []).slice().forEach((fn) => fn(ev)); return true; },
    CustomEvent: function (type, init) { this.type = type; this.detail = init && init.detail; },
    // what the module reads
    _leads: leads, _leadsLoaded: o.leadsLoaded === undefined ? true : o.leadsLoaded,
    _userClaims: 'claims' in o ? o.claims : {}, _user: 'user' in o ? o.user : { uid: 'U' },
    _companyProfile: o.profile || {}, _companyProfileLoaded: o.profileLoaded === undefined ? true : o.profileLoaded,
    _companyProfileLoadedKey: () => (ctx._companyProfileLoaded === true ? co.company : null),
    _resolveCompanyKey: async () => { co.asks++; if (co.resolveThrows) throw new Error('auth is not ready'); return 'resolved' in co ? co.resolved : co.company; },
    // company-profile.js's save, as it behaves: memory first, then the write; no database or no tenant = no write, no error
    _saveCompanyProfile: async (over) => {
      co.saves.push(clone(over));
      if (co.gate) await co.gate;   // a slow connection: the write is out until the test lets it land
      if (co.mode === 'noop') return ctx._companyProfile;
      const before = ctx._companyProfile;
      const tenant = ctx.db ? await ctx._resolveCompanyKey() : null;
      ctx._companyProfile = Object.assign({}, before, clone(over));
      if (!ctx.db || !tenant) return ctx._companyProfile;
      if (co.mode === 'denied' || co.mode === 'offline') {
        ctx._companyProfile = before;
        throw Object.assign(new Error(co.mode === 'denied' ? 'Missing or insufficient permissions.' : 'The client is offline.'), { code: co.mode === 'denied' ? 'permission-denied' : 'unavailable' });
      }
      co.writes.push({ company: tenant, payload: clone(over) });
      return ctx._companyProfile;
    },
    NBDJurisdiction: { resolveTimeZone: (p) => { co.zoneAsks.push(p); return o.zone !== undefined ? (typeof o.zone === 'function' ? o.zone(p) : o.zone) : ((p && p.zone) || ET); } },
    // every way out of the page is a spy
    fetch: sp.fetch, navigator: { sendBeacon: sp.beacon, setAppBadge: sp.badge, clearAppBadge: sp.badge, onLine: true, clipboard: { writeText: sp.clip } },
    open: sp.open,
    _functions: {}, _httpsCallable: (_f, name) => async (data) => { sp.callable(name, data); return { data: { ok: true } }; },
    updateDoc: sp.update, setDoc: sp.set, showToast: sp.toast,
    Notification: function () { sp.notify(); }, Audio: function () { sp.audio(); },
    SmartFollowup: { executeSuggestion: () => sp.sender('SmartFollowup.executeSuggestion') },
    NBDComms: { sendSMS: () => sp.sender('NBDComms.sendSMS'), sendEmail: () => sp.sender('NBDComms.sendEmail') },
    TemplatesLibrary: { pickAndRender: () => sp.sender('TemplatesLibrary.pickAndRender') },
    PortalLinkHelpers: { smsForLead: () => sp.sender('PortalLinkHelpers.smsForLead') },
    ReviewEngine: { paidInFullFor: () => false, sendReviewSMS: async () => sp.sender('ReviewEngine.sendReviewSMS'), sendReviewEmail: async () => sp.sender('ReviewEngine.sendReviewEmail'), referralLinkFor: async () => '' },
    // what the Call Center view needs around it (as tests/call-next-step-card-2026-12-03.test.js stubs it)
    NBDTriageDeck: { open() {} }, db: {}, collection: (_d, n) => n, where: () => null, orderBy: () => null, limit: () => null, query: (c) => c,
    getDocs: async (c) => ({ docs: (rowsDb[c] || []).map((r) => ({ id: r.id, data: () => Object.assign({}, r) })) }),
    location: { search: '', pathname: '/pro/dashboard.html', hash: '#/calls', assign: (u) => sp.nav('assign', u), replace: (u) => sp.nav('replace', u), reload: () => sp.nav('reload'), set href(v) { sp.nav('href', v); }, get href() { return ''; } }, localStorage: { getItem: () => null, setItem() {} },
    doc: (_db, col, id) => col + '/' + id, serverTimestamp: () => 'SERVER_TS', CSS: { escape: (s) => String(s) }, history: { replaceState() {} },
  };
  if (!o.noFlags) g.NBDFlags = { get: (n) => flags[n] };
  if (o.lastRows) g.NBDHomeAttention = { lastRows: o.lastRows };
  if (o.loader) g.ScriptLoader = makeLoader(() => ctx);
  const files = [];
  if (o.sw !== false) files.push(P.sw);
  if (o.logic !== false) files.push(P.logic);
  if (o.ui !== false) files.push(P.ui);
  if (o.view) VIEW_DEPS.concat([P.view]).forEach((f) => files.push(f));
  const srcMap = o.reference ? { [P.view]: mainView() } : null;
  ctx = K.loadInVm(files, g, srcMap ? { src: srcMap } : undefined);

  /** Deliver the observer's callbacks and the frames they ask for until the page is quiet. → rounds, or -1 if it never is. */
  function settle() {
    for (let rounds = 0; rounds < 25; rounds++) {
      let did = false;
      if (page.dirty) { page.dirty = false; if (observers.length) { observers.slice().forEach((ob) => ob.cb([], ob)); did = true; } }
      if (frames.length) { frames.splice(0).forEach((fn) => fn()); did = true; }
      if (!did) return rounds;
    }
    return -1;
  }
  const t = {
    ctx, dom, d, clock, log, page, sp, co, flags, leads, observers, frames, waits, everies, winL, mount, settle,
    get UI() { return ctx.NBDLeadWaitUI; },
    get CC() { return ctx.NBDCallCenter; },
    html: () => (drawn.length ? drawn[drawn.length - 1] : ''),
    draws: () => drawn.length,
    win(type, detail) { ctx.dispatchEvent({ type: type, detail: detail }); },
    onDoc(type) { K.fire(dom, d.body, type); },
    click(el) { K.click(dom, el); },
    type(el, v) { el.value = v; K.fire(dom, el, 'input'); },
    q: (sel) => d.querySelector('#view-calls ' + sel),
    quiet() { log.length = 0; },
  };
  t.settledIn = settle();
  log.length = 0;
  return t;
}
/** Open the Call Center on a tab, as a tap on it would. */
async function show(t, filter) {
  await t.CC.reload();
  t.CC.setFilter(filter || 'nextsteps');
  t.settle();
  return t;
}
/** The list the view last drew, one word per child: 'strip', 'heading', 'note', 'row <id>' or 'other:<classes>'. */
function listOf(t) {
  const doc = K.parseTags(t.html());
  const list = doc.$('.cc-list');
  return (list ? list.children : []).map((e) => (e.has('data-cc-nrow') ? 'row ' + e.attr('data-cc-nrow')
    : e.classes.indexOf('lw-strip') !== -1 ? 'strip' : e.classes.indexOf('lw-h') !== -1 ? 'heading'
      : e.classes.indexOf('cc-rescue-note') !== -1 ? 'note' : 'other:' + e.classes.join('.')));
}
const rowEl = (t, id) => t.d.querySelectorAll('#view-calls [data-cc-nrow]').filter((e) => e.getAttribute('data-cc-nrow') === id)[0] || null;
const rowChip = (t, id) => { const r = rowEl(t, id), top = r && r.querySelector('.cc-row-top'), list = chipsIn(top); return list.length === 1 ? list[0] : null; };
const stepRows = (list) => list.map((l) => ({ c: { id: 'L:' + l.id, leadId: l.id }, lead: l, s: { action: 'call_back', score: 1 } }));
const headOf = (res) => K.parseTags((res && res.head) || '');
const text1 = (el) => (el ? el.text.replace(/\s+/g, ' ').trim() : null);

(async () => {
  await block('1. a chip on each kind of lead card, never on a job card', async () => {
    const t = boot();
    ok('the module is there: NBDLeadWaitUI.nextSteps and .refresh', !!t.UI && typeof t.UI.nextSteps === 'function' && typeof t.UI.refresh === 'function');
    const w1 = said(t.leads[0], t.leads);
    ok('control: the pure module calls W1 "Waiting 6 min", still inside the limit', !!w1 && w1.text === 'Waiting 6 min' && w1.state === 'waiting', JSON.stringify(w1));
    const k = chipOn(t, 'board', 'W1');
    ok('kanban card: one chip inside .kc-tags, after the tags already there', !!k && k.parentNode === cardEl(t, 'board', 'W1').querySelector('.kc-tags') && k.parentNode.children[0].className === 'kc-tag' && k.parentNode.children[k.parentNode.children.length - 1] === k);
    ok('it is a span with its own classes (never kc-tag) and the marker attribute', !!k && k.tagName === 'SPAN' && k.className === 'lw-chip lw-waiting' && k.hasAttribute('data-lw-chip'), k && k.className);
    ok('its words and title are the pure module\'s, and it has no aria-label (a bare span cannot be named; its words are its content)', !!k && k.textContent === w1.text && k.getAttribute('title') === w1.title && !k.hasAttribute('aria-label'), k && k.getAttribute('aria-label'));
    ok('the title says when it arrived, the reply clock and when it is due', /^Arrived Thu 11:54 AM\. Reply clock: 15 min, 7:00 AM to 8:00 PM ET\. Due by Thu 12:09 PM\.$/.test(w1.title), w1.title);
    const l = chipOn(t, 'list', 'W1'), c = chipOn(t, 'cards', 'W1');
    ok('desktop list row: the chip is inside td.cl-name', !!l && l.parentNode === cardEl(t, 'list', 'W1').querySelector('td.cl-name') && l.textContent === 'Waiting 6 min');
    ok('phone list card: the chip is inside .cl-card-meta', !!c && c.parentNode === cardEl(t, 'cards', 'W1').querySelector('.cl-card-meta') && c.textContent === 'Waiting 6 min');
    const late = chipOn(t, 'board', 'L1'), later = chipOn(t, 'board', 'L2'), ans = chipOn(t, 'board', 'A1'), snz = chipOn(t, 'board', 'SNZ');
    ok('past the limit: the late class, the same words, a title that says so', !!late && late.className === 'lw-chip lw-late' && words(late) === 'Waiting 42 min' && / Past the limit\.$/.test(late.getAttribute('title')), late && late.className + ' | ' + words(late));
    ok('a long wait reads in hours', !!later && later.className === 'lw-chip lw-late' && words(later) === 'Waiting 3 h');
    ok('an answered lead shows how long the answer took', !!ans && ans.className === 'lw-chip lw-answered' && ans.textContent === 'Answered in 4 min');
    ok('a snoozed lead still shows its wait (the chip does not hide a parked lead)', !!snz && snz.className === 'lw-chip lw-late' && words(snz) === 'Waiting 60 min');
    let wrong = [];
    t.leads.forEach((lead) => SURFACES.forEach((where) => {
      const want = said(lead, t.leads), got = chipOn(t, where, lead.id), n = chipsIn(cardEl(t, where, lead.id)).length;
      if (want ? !(got && n === 1 && words(got) === want.text && got.className === 'lw-chip lw-' + want.state && got.getAttribute('title') === want.title) : n !== 0) wrong.push(where + ' ' + lead.id);
    }));
    ok('every lead on every surface shows exactly what the pure module says, or nothing', wrong.length === 0, wrong.join(', '));
    ok('no chip: a lead older than 30 days, an imported lead, a card whose lead is not loaded', ['OLD', 'IMP', 'ZZZ'].every((id) => SURFACES.every((where) => chipsIn(cardEl(t, where, id)).length === 0)));
    ok('15 chips in all (5 timed leads on 3 surfaces)', allChips(t).length === 15, String(allChips(t).length));
    ok('control: the job cards are on the page, and L1\'s own cards carry a chip', SURFACES.every((where) => !!cardEl(t, where, 'L1', 'J1') && !!chipOn(t, where, 'L1')));
    ok('a job card gets no chip: kanban (data-job-id on the card)', chipsIn(cardEl(t, 'board', 'L1', 'J1')).length === 0);
    ok('a job row gets no chip: desktop list (data-job-id on its stage select)', chipsIn(cardEl(t, 'list', 'L1', 'J1')).length === 0);
    ok('a job card gets no chip: phone list', chipsIn(cardEl(t, 'cards', 'L1', 'J1')).length === 0);
    ok('a chip takes no clicks: no listener, no data-action / data-cc / data-lw, no href, no tabindex', allChips(t).every((x) => Object.keys(x.listeners).length === 0 && Object.keys(x.capture).length === 0 && ['data-action', 'data-cc', 'data-lw', 'href', 'tabindex', 'role'].every((a) => !x.hasAttribute(a))));
    ok('one observer on document.body, for childList changes in the whole subtree', t.observers.length === 1 && t.observers[0].target === t.d.body && t.observers[0].init.childList === true && t.observers[0].init.subtree === true);
    ok('the first paint settled (the observer did not chase its own writes)', t.settledIn >= 0 && t.settledIn <= 3, String(t.settledIn));
  });

  await block('2. painting again changes nothing; a board drawn again gets its chips back', async () => {
    const t = boot();
    const before = chipOn(t, 'board', 'W1');
    t.quiet();
    t.UI.refresh();
    ok('refresh() with nothing changed performs zero DOM writes', t.log.length === 0, t.log.join(', '));
    ok('...and the chip is the same element', chipOn(t, 'board', 'W1') === before);
    t.d.body.appendChild(t.d.createElement('div'));   // something else on the page changed
    t.quiet();
    const rounds = t.settle();
    ok('an unrelated change wakes the observer; its paint writes nothing and the page goes quiet', rounds >= 1 && t.log.length === 0, rounds + ' rounds, ' + t.log.join(', '));
    t.d.querySelector('#board').innerHTML = boardHtml(CARD_IDS);   // the kanban drew its columns again: no event at all
    ok('control: a board drawn again has no chips', chipsIn(t.d.querySelector('#board')).length === 0);
    const r2 = t.settle();
    ok('the observer puts the chips back (through requestAnimationFrame), then stops', r2 >= 1 && chipsIn(t.d.querySelector('#board')).length === 5 && words(chipOn(t, 'board', 'L1')) === 'Waiting 42 min', r2 + ' rounds');
    const home = cardEl(t, 'board', 'W1').querySelector('.kc-tags');
    const twin = t.d.createElement('span'); twin.setAttribute('data-lw-chip', ''); twin.className = 'lw-chip lw-late'; twin.textContent = 'stale';
    home.appendChild(twin);
    t.settle();
    ok('a second chip in one card is taken out: one chip per card', chipsIn(home).length === 1 && chipOn(t, 'board', 'W1').textContent === 'Waiting 6 min');
    // a lead changed in place (no new array, no event): the next paint after a moment reads it
    t.leads[1].lastContactedAt = NOW - 30 * MIN;   // L1 was reached; when exactly is not pinned, so there is nothing honest to show
    t.clock.tick(3000);
    t.d.querySelector('#board').innerHTML = boardHtml(CARD_IDS);
    t.settle();
    ok('a lead changed in place: its chip is gone on the next paint, the others stay', chipsIn(cardEl(t, 'board', 'L1')).length === 0 && chipOn(t, 'board', 'W1') !== null && chipsIn(t.d.querySelector('#board')).length === 4, String(chipsIn(t.d.querySelector('#board')).length));
    t.UI.refresh(); t.settle();
    ok('...and it leaves the cards that were not drawn again too', SURFACES.every((where) => chipsIn(cardEl(t, where, 'L1')).length === 0) && allChips(t).length === 12, String(allChips(t).length));
  });

  await block('3. the chip moves with the clock', async () => {
    const t = boot();
    const chip = chipOn(t, 'board', 'W1');
    ok('one 60-second interval', t.everies.filter((ms) => ms === 60000).length === 1, JSON.stringify(t.everies));
    t.clock.tick(MIN); t.settle();
    ok('a minute later the same element reads 7 min', chipOn(t, 'board', 'W1') === chip && chip.textContent === 'Waiting 7 min' && chip.className === 'lw-chip lw-waiting', chip.textContent);
    t.clock.tick(7 * MIN); t.settle();
    ok('at 14 minutes it is still waiting', chip.textContent === 'Waiting 14 min' && chip.className === 'lw-chip lw-waiting', chip.textContent);
    ok('control: 2 leads are past the limit so far', pillShows(t) === '2', String(pillShows(t)));
    t.clock.tick(MIN); t.settle();
    ok('at the 15-minute limit it turns late: class, title and count', chipOn(t, 'board', 'W1') === chip && chip.className === 'lw-chip lw-late' && words(chip) === 'Waiting 15 min' && / Past the limit\.$/.test(chip.getAttribute('title')) && pillShows(t) === '3', chip.className + ' | ' + words(chip) + ' | ' + pillShows(t));
    ok('...on the list row and the phone card too', chipOn(t, 'list', 'W1').className === 'lw-chip lw-late' && chipOn(t, 'cards', 'W1').className === 'lw-chip lw-late');
    t.d.hidden = true;
    t.clock.tick(5 * MIN); t.settle();
    ok('a hidden tab is left alone: the tick does nothing', words(chip) === 'Waiting 15 min', words(chip));
    t.d.hidden = false;
    t.onDoc('visibilitychange'); t.clock.tick(300); t.settle();
    ok('coming back to the tab catches up at once', words(chip) === 'Waiting 20 min', words(chip));
    t.d.hidden = true; t.clock.tick(3 * MIN); t.d.hidden = false;
    t.clock.tick(MIN); t.settle();
    ok('...and without that event the next tick catches up', words(chip) === 'Waiting 24 min', words(chip));

    const night = Date.parse('2026-12-11T02:30:00Z');   // 9:30 PM in New York: closed since 8:00 PM
    const n = boot({ now: night, cards: ['P1', 'P2'], leads: [
      { id: 'P1', stage: 'new', createdAt: night - 30 * MIN },    // arrived 9:00 PM: the clock has not started
      { id: 'P2', stage: 'new', createdAt: night - 100 * MIN },   // arrived 7:50 PM: ten minutes ran, then it paused
    ] });
    const p1 = chipOn(n, 'board', 'P1'), p2 = chipOn(n, 'board', 'P2');
    ok('after hours: a lead that arrived after closing reads "After hours"', !!p1 && p1.className === 'lw-chip lw-paused' && p1.textContent === 'After hours', p1 && p1.textContent);
    ok('after hours: a lead that was waiting at closing shows its paused wait', !!p2 && p2.className === 'lw-chip lw-paused' && p2.textContent === 'Waiting 10 min, paused', p2 && p2.textContent);
    ok('a paused lead is not on the count', pillShows(n) === null, String(pillShows(n)));
  });

  await block('4. it paints again when the data, the flags, the profile or the calls arrive', async () => {
    const t = boot();
    const chip = chipOn(t, 'board', 'W1');
    let i = 0;
    for (const name of ['nbd:data-refreshed', 'nbd:view-entered', 'nbd:flags-loaded', 'nbd:company-profile-loaded', 'nbd:attention-loaded']) {
      i++;
      t.leads[0].createdAt = NOW - (6 + i) * MIN;   // changed in place: only a fresh read can see it
      t.win(name, { name: 'crm' });
      t.clock.tick(300); t.settle();
      ok(name + ' on window paints again', chip.textContent === 'Waiting ' + (6 + i) + ' min', chip.textContent);
    }
    t.leads[0].createdAt = NOW - 13 * MIN;
    t.onDoc('leadsChanged');
    ok('leadsChanged on document: nothing yet (the columns are about to be drawn again)', chip.textContent === 'Waiting 11 min', chip.textContent);
    t.clock.tick(300); t.settle();
    ok('...then, a tick later, it paints', chip.textContent === 'Waiting 13 min', chip.textContent);
    ok('control: L1 and L2 are late, 2 on the count', chipOn(t, 'board', 'L1').className === 'lw-chip lw-late' && pillShows(t) === '2');
    // Home's call rows arrive: a call the rep placed 2 minutes after L1 came in, and one to L2's number filed on nobody
    t.ctx.NBDHomeAttention = { lastRows: [
      { id: 'c1', userId: 'U', leadId: 'L1', direction: 'outbound', status: 'noted', startedAtMs: NOW - 40 * MIN },
      { id: 'c2', userId: 'U', leadId: null, phoneDigits: '5135550103', direction: 'outbound', status: 'noted', startedAtMs: NOW - 170 * MIN },
      { id: 'c3', userId: 'U', leadId: 'W1', direction: 'inbound', status: 'short', startedAtMs: NOW - 5 * MIN },   // a missed call from the customer is not a reply
    ] };
    t.win('nbd:attention-loaded'); t.clock.tick(300); t.settle();
    const a = chipOn(t, 'board', 'L1'), b = chipOn(t, 'board', 'L2');
    ok('a call filed on the lead answers it: "Answered in 2 min"', !!a && a.className === 'lw-chip lw-answered' && a.textContent === 'Answered in 2 min', a && a.textContent);
    ok('a call to the lead\'s number, filed on nobody, answers it too', !!b && b.className === 'lw-chip lw-answered' && b.textContent === 'Answered in 10 min', b && b.textContent);
    ok('a missed call from the customer leaves the lead waiting', chipOn(t, 'board', 'W1').className === 'lw-chip lw-waiting');
    ok('the count follows: nobody is past the limit now', pillShows(t) === null, String(pillShows(t)));
  });

  await block('4b. Home\'s call rows are the signed-in account\'s: another account on the same page never borrows them', async () => {
    // Home reads its rows with where('userId', '==', uid) and keeps them until it counts again; an in-place sign-in
    // as someone else (another tab) swaps window._user, the leads and the profile, but not those rows.
    const row = (uid) => ({ id: 'c1', userId: uid, leadId: 'L1', direction: 'outbound', status: 'noted', startedAtMs: NOW - 40 * MIN });
    const t = boot();
    t.ctx.NBDHomeAttention = { lastRows: [row('U')] };
    t.win('nbd:attention-loaded'); t.clock.tick(300); t.settle();
    ok('control: the signed-in rep\'s own call answers L1 (L2 is still late: 1 on the count)', chipOn(t, 'board', 'L1').textContent === 'Answered in 2 min' && pillShows(t) === '1', chipOn(t, 'board', 'L1').textContent + ' / ' + pillShows(t));
    t.ctx._user = { uid: 'V' };
    t.win('nbd:company-profile-loaded'); t.clock.tick(300); t.settle();
    const l1 = chipOn(t, 'board', 'L1');
    ok('another account signs in: the last account\'s call answers nobody, L1 is waiting again', !!l1 && l1.className === 'lw-chip lw-late' && words(l1) === 'Waiting 42 min', words(l1));
    ok('...and the count beside Call Center is back to 2', pillShows(t) === '2', String(pillShows(t)));
    t.ctx.NBDHomeAttention = { lastRows: [row('V')] };
    t.win('nbd:attention-loaded'); t.clock.tick(300); t.settle();
    ok('rows Home counted for the new account are used', chipOn(t, 'board', 'L1').textContent === 'Answered in 2 min' && pillShows(t) === '1', chipOn(t, 'board', 'L1').textContent + ' / ' + pillShows(t));
    const none = boot();
    none.ctx.NBDHomeAttention = { lastRows: [{ id: 'c1', leadId: 'L1', direction: 'outbound', status: 'noted', startedAtMs: NOW - 40 * MIN }] };
    none.win('nbd:attention-loaded'); none.clock.tick(300); none.settle();
    ok('a row that does not say whose it is answers nobody', words(chipOn(none, 'board', 'L1')) === 'Waiting 42 min', words(chipOn(none, 'board', 'L1')));
    const anon = boot({ user: null });
    anon.ctx.NBDHomeAttention = { lastRows: [row('U')] };
    anon.win('nbd:attention-loaded'); anon.clock.tick(300); anon.settle();
    ok('nobody signed in: no row is anyone\'s', words(chipOn(anon, 'board', 'L1')) === 'Waiting 42 min', words(chipOn(anon, 'board', 'L1')));
  });

  await block('5. the kill switch: feature_flags leadWait === false', async () => {
    const off = boot({ flag: false });
    ok('off from the start: no chip, no count', allChips(off).length === 0 && off.d.querySelectorAll('.lw-nav').length === 0);
    ok('...and nextSteps answers null, so the Call Center draws its list as before', off.UI.nextSteps(stepRows(off.leads)) === null);
    const t = boot();
    ok('control: on by default (15 chips, 2 on the count)', allChips(t).length === 15 && pillShows(t) === '2');
    t.flags.leadWait = false;
    t.win('nbd:flags-loaded'); t.clock.tick(300); t.settle();
    ok('the flag arrives as false: every chip is removed', allChips(t).length === 0, String(allChips(t).length));
    ok('...and the sidebar count it painted', t.d.querySelectorAll('.lw-nav').length === 0);
    ok('...and nothing else: the Call Center\'s own badge and the cards\' own tags are still there', !!t.d.querySelector('#callsNavBadge') && t.d.querySelectorAll('.kc-tag').length === 9 && t.d.querySelector('#callsNavBadge').className === 'nbadge dn');
    t.d.querySelector('#board').innerHTML = boardHtml(CARD_IDS); t.settle(); t.clock.tick(2 * MIN); t.settle();
    ok('it stays off through new cards and ticks', allChips(t).length === 0);
    t.flags.leadWait = undefined;
    t.win('nbd:flags-loaded'); t.clock.tick(300); t.settle();
    ok('the flag cleared: everything is back', allChips(t).length === 15 && pillShows(t) === '2', allChips(t).length + ' / ' + pillShows(t));
    ok('only the value false turns it off (0, an empty string, null and "false" leave it on)', [0, '', null, 'false'].every((v) => allChips(boot({ flag: v })).length === 15));
    ok('no NBDFlags at all: on', allChips(boot({ noFlags: true })).length === 15);
  });

  await block('6. nothing before the leads have loaded', async () => {
    const t = boot({ leadsLoaded: false });
    ok('leads not loaded: no chip, no count', allChips(t).length === 0 && pillOf(t) === null);
    t.clock.tick(3000); t.settle();
    ok('...still nothing while it waits', allChips(t).length === 0);
    t.ctx._leadsLoaded = true;   // no event: the retry finds it
    t.clock.tick(500); t.settle();
    ok('it looks again every 500 ms and paints once they are in', allChips(t).length === 15 && pillShows(t) === '2', String(allChips(t).length));
    const tries = t.waits.filter((ms) => ms === 500).length;
    t.clock.tick(5000);
    ok('...and stops looking', t.waits.filter((ms) => ms === 500).length === tries, tries + ' then ' + t.waits.filter((ms) => ms === 500).length);

    const never = boot({ leadsLoaded: false });
    never.clock.tick(200 * 500);
    const n = never.waits.filter((ms) => ms === 500).length;
    ok('leads that never load: it gives up after at most 120 looks', n >= 100 && n <= 120, String(n));
    never.ctx._leadsLoaded = true;
    never.clock.tick(MIN); never.settle();
    ok('...and the minute tick still paints if they turn up late', allChips(never).length === 15, String(allChips(never).length));

    for (const bad of [null, undefined, 'nope', { length: 3 }]) {
      const b = boot({ leads: () => bad });
      b.clock.tick(MIN); b.settle();
      ok('_leads = ' + JSON.stringify(bad) + ': nothing throws, nothing is painted', allChips(b).length === 0 && typeof b.UI.refresh === 'function');
    }
    const odd = boot({ cards: ['W1', 'L1'], leads: () => [null, 7, 'x', {}, { id: '' }, { id: 'W1', stage: 'new', createdAt: NOW - 6 * MIN }, { id: 'L1', stage: 'new', createdAt: { seconds: (NOW - 42 * MIN) / 1000 } }] });
    ok('rows that are not leads are skipped; a Firestore-style createdAt is read', chipOn(odd, 'board', 'W1') !== null && words(chipOn(odd, 'board', 'L1')) === 'Waiting 42 min');
    const noHelper = boot({ sw: false });
    ok('without schedule-window.js there is no clock: no chip, no count, no error', allChips(noHelper).length === 0 && pillShows(noHelper) === null);
  });

  await block('7. two tenants, one code path: each gets its own numbers', async () => {
    const profB = { zone: 'America/Chicago', leadWait: { slaMinutes: 60, openMin: 480, closeMin: 1020 } };
    const a = boot(), b = boot({ profile: profB, company: 'B' });
    const wantB = said(b.leads[1], b.leads, { profile: profB, tz: 'America/Chicago' });
    ok('control: the pure module gives tenant B "8:00 AM to 5:00 PM" in its own zone, and L1 is inside B\'s 60 minutes', /Reply clock: 60 min, 8:00 AM to 5:00 PM /.test(wantB.title) && !/ ET\./.test(wantB.title) && wantB.state === 'waiting', wantB.title);
    const la = chipOn(a, 'board', 'L1'), lb = chipOn(b, 'board', 'L1');
    ok('tenant A (15 min, Eastern): L1 is late at 42 minutes', la.className === 'lw-chip lw-late' && / 15 min, 7:00 AM to 8:00 PM ET\./.test(la.getAttribute('title')));
    ok('tenant B (60 min, Central): the same lead is still waiting, with B\'s clock in the title', lb.className === 'lw-chip lw-waiting' && lb.textContent === 'Waiting 42 min' && lb.getAttribute('title') === wantB.title, lb.getAttribute('title'));
    ok('the counts differ: 2 for A, 1 for B', pillShows(a) === '2' && pillShows(b) === '1', pillShows(a) + ' / ' + pillShows(b));
    ok('the zone is asked of NBDJurisdiction with this tenant\'s own profile', b.co.zoneAsks.length > 0 && b.co.zoneAsks.every((p) => p === b.ctx._companyProfile) && a.co.zoneAsks.every((p) => p === a.ctx._companyProfile));
    const ha = headOf(a.UI.nextSteps(stepRows(a.leads))), hb = headOf(b.UI.nextSteps(stepRows(b.leads)));
    ok('the Call Center line and heading: A says 15 min (2)', /^Reply clock: 15 min, 7:00 AM to 8:00 PM ET\./.test(text1(ha.$('.lw-strip'))) && text1(ha.$('.lw-h')) === 'Uncontacted > 15 min (2)', text1(ha.$('.lw-strip')) + ' | ' + text1(ha.$('.lw-h')));
    ok('...B says 60 min (1), in its own hours', text1(hb.$('.lw-strip')).indexOf('Reply clock: 60 min, ' + LW.hoursLabel(LW.config(profB), 'America/Chicago') + '.') === 0 && text1(hb.$('.lw-h')) === 'Uncontacted > 60 min (1)', text1(hb.$('.lw-strip')) + ' | ' + text1(hb.$('.lw-h')));
    // the same window changes tenant: nothing of A's may linger
    a.ctx._companyProfile = profB; a.co.company = 'B';
    a.win('nbd:company-profile-loaded'); a.clock.tick(300); a.settle();
    const moved = chipOn(a, 'board', 'L1');
    ok('the profile of another company lands in the same window: the chips and the count are that company\'s', moved.className === 'lw-chip lw-waiting' && moved.getAttribute('title') === wantB.title && pillShows(a) === '1', moved.getAttribute('title') + ' | ' + pillShows(a));
  });

  await block('8. a stored setting is never trusted', async () => {
    const hostile = [
      { leadWait: { slaMinutes: '<img src=x onerror=alert(1)>', openMin: { $gt: 0 }, closeMin: -5 } },
      { leadWait: '"><script>alert(1)</script>' }, { leadWait: [5, 60, 120] }, { leadWait: null }, { leadWait: { slaMinutes: 0, openMin: 900, closeMin: 600 } },
      { leadWait: { slaMinutes: 1e9, openMin: NaN, closeMin: Infinity } },
    ];
    hostile.forEach((profile, i) => {
      const t = boot({ profile: profile });
      const chip = chipOn(t, 'board', 'L1'), res = t.UI.nextSteps(stepRows(t.leads)), h = headOf(res);
      ok('malformed leadWait #' + (i + 1) + ': the defaults apply and nothing of it reaches the page', !!chip && / 15 min, 7:00 AM to 8:00 PM ET\./.test(chip.getAttribute('title')) && pillShows(t) === '2' &&
        /^Reply clock: 15 min, 7:00 AM to 8:00 PM ET\./.test(text1(h.$('.lw-strip'))) && h.$$('img').length === 0 && h.$$('script').length === 0 && res.head.indexOf('alert') === -1, res.head.slice(0, 300));
    });
    for (const zone of ['Mars/Olympus', '', null, 42, { toString() { return 'x'; } }, () => { throw new Error('no zone'); }]) {
      const t = boot({ zone: zone });
      const chip = chipOn(t, 'board', 'L1');
      ok('a zone answer of ' + (typeof zone === 'function' ? 'a throw' : JSON.stringify(zone)) + ': Eastern, and no error', !!chip && / 7:00 AM to 8:00 PM ET\./.test(chip.getAttribute('title')), chip && chip.getAttribute('title'));
    }
    const noJ = boot(); noJ.ctx.NBDJurisdiction = undefined; noJ.UI.refresh(); noJ.settle();
    ok('no NBDJurisdiction: Eastern', / ET\./.test(chipOn(noJ, 'board', 'L1').getAttribute('title')));
    // ids are data: a card is matched by its attribute, never by a selector built from the id
    const ids = ['we"ird<b>&', '__proto__', 'constructor', 'a b', 'L:1'];
    const t = boot({ cards: ['W1'], leads: () => ids.map((id, i) => ({ id: id, stage: 'new', createdAt: NOW - (20 + i) * MIN })).concat([{ id: 'W1', stage: 'new', createdAt: NOW - 6 * MIN }]) });
    ids.forEach((id) => { const card = t.d.createElement('div'); card.className = 'k-card'; card.setAttribute('data-id', id); const tags = t.d.createElement('div'); tags.className = 'kc-tags'; card.appendChild(tags); t.d.querySelector('#board').appendChild(card); });
    const rounds = t.settle();
    const got = t.d.querySelectorAll('#board .k-card').filter((e) => ids.indexOf(e.getAttribute('data-id')) !== -1).map((e) => { const c = chipsIn(e); return c.length === 1 ? words(c[0]) : 'x' + c.length; });
    ok('lead ids with quotes, angle brackets, spaces or object-prototype names each get their own chip', rounds >= 1 && same(got, ['Waiting 20 min', 'Waiting 21 min', 'Waiting 22 min', 'Waiting 23 min', 'Waiting 24 min']), JSON.stringify(got));
    ok('...and they are counted (5 past the limit)', pillShows(t) === '5', String(pillShows(t)));
  });

  await block('9. the sidebar count on Call Center', async () => {
    const t = boot();
    const pill = pillOf(t);
    ok('a pill inside #nav-calls with the number of leads past the limit', !!pill && pill.tagName === 'SPAN' && pill.parentNode === t.d.querySelector('#nav-calls') && pill.textContent === '2' && pill.hidden === false);
    ok('its label says what the number is', !!pill && pill.getAttribute('aria-label') === '2 new leads past the reply limit' && pill.getAttribute('title') === '2 new leads past the reply limit', pill && pill.getAttribute('aria-label'));
    ok('its own element and class: not #callsNavBadge, not .nbadge', !!pill && pill !== t.d.querySelector('#callsNavBadge') && pill.id !== 'callsNavBadge' && pill.className === 'lw-nav' && t.d.querySelectorAll('.lw-nav').length === 1);
    ok('the Call Center\'s own badge is untouched', t.d.querySelector('#callsNavBadge').className === 'nbadge dn' && t.d.querySelector('#callsNavBadge').textContent === '');
    ok('a snoozed lead is late on its card but not on the count', chipOn(t, 'board', 'SNZ').className === 'lw-chip lw-late' && pill.textContent === '2');
    // parked the ways Next steps parks: none of them is counted
    t.leads[1].followUp = '2026-12-20';                                               // L1: a follow-up date ahead
    t.leads[2].nextStepHold = { action: 'call_back', untilMs: NOW + DAY, kind: 'done' };   // L2: a hold still running
    t.UI.refresh(); t.settle();
    ok('a follow-up date ahead and a running hold park a lead: the pill hides at 0', pillOf(t) === null || pillOf(t).hidden === true, String(pillShows(t)));
    ok('...the chips stay (those leads are still late on their cards)', chipOn(t, 'board', 'L1').className === 'lw-chip lw-late' && chipOn(t, 'board', 'L2').className === 'lw-chip lw-late');
    t.leads[1].followUp = '2026-12-10';   // today is not "ahead"
    t.UI.refresh(); t.settle();
    ok('one lead back: the pill shows 1, in the singular', pillShows(t) === '1' && pillOf(t).getAttribute('aria-label') === '1 new lead past the reply limit', pillOf(t) && pillOf(t).getAttribute('aria-label'));
    t.leads[1].stage = 'lost'; t.leads[1]._stageKey = 'lost';
    t.UI.refresh(); t.settle();
    ok('a lost lead is not counted', pillShows(t) === null, String(pillShows(t)));

    const v = boot({ claims: { role: 'viewer', companyId: 'C1' } });
    ok('a viewer gets no count (they have no Next steps tab)', pillShows(v) === null && v.d.querySelectorAll('.lw-nav').length === 0);
    ok('...but sees the chips: the same leads they can already read', allChips(v).length === 15);
    const early = boot({ claims: null });
    ok('claims not loaded yet: no count (the role is not known)', pillShows(early) === null);
    early.ctx._userClaims = {};
    early.clock.tick(MIN); early.settle();
    ok('...it shows once they are in', pillShows(early) === '2', String(pillShows(early)));
    for (const role of ['sales_rep', 'manager', 'company_admin', 'admin', 'owner']) {
      ok('a ' + role + ' sees the count', pillShows(boot({ claims: { role: role, companyId: 'C1' } })) === '2');
    }
    const bare = boot({ nav: false });
    ok('a page with no Call Center entry (the customer page): chips paint, nothing throws', allChips(bare).length === 15 && bare.d.querySelectorAll('.lw-nav').length === 0);
    ok('no toast, no notification, no app-icon badge, no sound', [t, v, early].every((x) => x.sp.toast.calls.length + x.sp.notify.calls.length + x.sp.badge.calls.length + x.sp.audio.calls.length === 0));
  });

  await block('9b. the follow-up park uses the day the Call Center uses, in any tenant zone', async () => {
    // 06:00 UTC on Dec 11 is 1:00 AM Friday in New York (the Call Center's day: Dec 11) and 10:00 PM Thursday in Los Angeles (Dec 10).
    const at = Date.parse('2026-12-11T06:00:00Z');
    const mk = () => [
      { id: 'P1', firstName: 'Pia', lastName: 'Tomorrow', stage: 'new', createdAt: Date.parse('2026-12-10T18:00:00Z'), followUp: '2026-12-11', phone: '(513) 555-0301' },   // 10 AM in LA, ten open hours ago; a follow-up dated "tomorrow" there
      { id: 'P2', firstName: 'Pat', lastName: 'Ahead', stage: 'new', createdAt: Date.parse('2026-12-10T18:05:00Z'), followUp: '2026-12-12', phone: '(513) 555-0302' },       // ahead of both days
      { id: 'P3', firstName: 'Pam', lastName: 'Plain', stage: 'new', createdAt: Date.parse('2026-12-10T18:10:00Z'), phone: '(513) 555-0303' },                                 // no follow-up at all
    ];
    const group = (t) => { const l = listOf(t), from = l.indexOf('heading'), to = l.indexOf('note'); return from < 0 ? [] : l.slice(from + 1, to < 0 ? l.length : to).sort(); };
    const run = async (zone) => { const t = boot({ view: true, now: at, zone: zone, leads: mk, lastRows: [] }); await show(t); return t; };
    const east = await run(ET), west = await run('America/Los_Angeles');
    ok('control, Eastern tenant: P1 (follow-up today) and P3 are past the limit and P2 (ahead) is parked', pillShows(east) === '2' && same(group(east), ['row L:P1', 'row L:P3']) && listOf(east).indexOf('row L:P2') === -1, pillShows(east) + ' | ' + listOf(east).join(','));
    ok('Los Angeles tenant: the Call Center still lists P1 (its day is Dec 11), so the count and the group list P1 too', pillShows(west) === '2' && same(group(west), ['row L:P1', 'row L:P3']), pillShows(west) + ' | ' + listOf(west).join(','));
    ok('...and P2, dated ahead of both days, is in neither the list nor the count', listOf(west).indexOf('row L:P2') === -1);
    ok('...the heading says what the count says', text1(headOf(west.UI.nextSteps(stepRows(west.leads))).$('.lw-h')) === 'Uncontacted > 15 min (2)', text1(headOf(west.UI.nextSteps(stepRows(west.leads))).$('.lw-h')));
  });

  await block('10. NBDLeadWaitUI.nextSteps(rows): the split the Call Center prints', async () => {
    const t = boot();
    const by = {}; t.leads.forEach((l) => { by[l.id] = l; });
    const rows = stepRows([by.W1, by.L1, by.A1, by.L2, by.SNZ, by.IMP]);
    const copy = rows.slice(), snap = JSON.stringify(rows);
    t.quiet();
    const res = t.UI.nextSteps(rows);
    ok('an owner gets { head, late, rest }', !!res && typeof res.head === 'string' && Array.isArray(res.late) && Array.isArray(res.rest));
    ok('late = the rows past the limit, longest wait first (L2 at 3 h, then L1 at 42 min)', res.late.length === 2 && res.late[0] === rows[3] && res.late[1] === rows[1]);
    ok('rest = the others in the order given: waiting, answered, snoozed, imported', res.rest.length === 4 && res.rest[0] === rows[0] && res.rest[1] === rows[2] && res.rest[2] === rows[4] && res.rest[3] === rows[5]);
    ok('the same row objects, nothing copied, nothing changed, the array left as it was', res.late.length + res.rest.length === rows.length && rows.every((r, i) => r === copy[i]) && JSON.stringify(rows) === snap);
    ok('it only builds: no DOM write', t.log.length === 0, t.log.join(', '));
    const h = headOf(res), strip = h.$('.lw-strip'), head = h.$('.lw-h'), btn = h.$('[data-lw="edit"]');
    ok('head, first: the reply clock line, drawn as a .cc-empty', !!strip && strip.tag === 'div' && strip.classes.indexOf('cc-empty') !== -1 && /^Reply clock: 15 min, 7:00 AM to 8:00 PM ET\./.test(text1(strip)), text1(strip));
    ok('...with a Change button for someone who may edit: a real button, and no data-cc', !!btn && btn.tag === 'button' && btn.attr('type') === 'button' && !btn.has('data-cc') && text1(btn) === 'Change' && btn.start > strip.start);
    ok('...whose spoken name starts with the word on it and says what it changes', !!btn && /^Change the reply clock$/.test(btn.attr('aria-label') || ''), btn && btn.attr('aria-label'));
    ok('...and a status line for what a save answers', !!h.$('.lw-strip [role="status"]'));
    ok('head, second: the group heading, drawn as a .cc-ncalls-h, the > escaped', !!head && head.tag === 'div' && head.classes.indexOf('cc-ncalls-h') !== -1 && text1(head) === 'Uncontacted > 15 min (2)' && res.head.indexOf('Uncontacted &gt; 15 min (2)') !== -1 && head.start > strip.start, text1(head));
    ok('no inline handler and no inline style in the head', h.all.every((e) => Object.keys(e.attrs).every((a) => !/^on/i.test(a) && a !== 'style')));

    const one = t.UI.nextSteps(stepRows([by.L1]));
    ok('a searched list counts only the rows it shows: (1)', one.late.length === 1 && one.rest.length === 0 && text1(headOf(one).$('.lw-h')) === 'Uncontacted > 15 min (1)');
    const none = t.UI.nextSteps(stepRows([by.W1, by.A1]));
    ok('nobody late: no heading, the line still shows', none.late.length === 0 && none.rest.length === 2 && !headOf(none).$('.lw-h') && !!headOf(none).$('.lw-strip'));
    const empty = t.UI.nextSteps([]);
    ok('no rows at all: empty lists and the line', !!empty && empty.late.length === 0 && empty.rest.length === 0 && !!headOf(empty).$('.lw-strip'));
    const odd = [null, {}, { lead: null }, { lead: { id: 'nobody' } }, rows[1]];
    const o2 = t.UI.nextSteps(odd);
    ok('rows that carry no lead go to rest, in order; nothing throws', !!o2 && o2.late.length === 1 && o2.late[0] === rows[1] && o2.rest.length === 4 && o2.rest.every((r, i) => r === odd[i]));
    for (const junk of [null, undefined, 'rows', 7]) {
      const r = t.UI.nextSteps(junk);
      ok('nextSteps(' + JSON.stringify(junk) + '): empty lists, no error', !!r && r.late.length === 0 && r.rest.length === 0 && typeof r.head === 'string');
    }
    const tie = boot({ leads: () => ['T1', 'T2', 'T3'].map((id) => ({ id: id, stage: 'new', createdAt: NOW - 30 * MIN })) });
    const tr = stepRows(tie.leads), tres = tie.UI.nextSteps(tr);
    ok('equal waits keep the order they came in', tres.late.length === 3 && tres.late.every((r, i) => r === tr[i]));

    ok('a viewer gets null', boot({ claims: { role: 'viewer', companyId: 'C1' } }).UI.nextSteps(rows) === null);
    ok('the flag set to false gives null', boot({ flag: false }).UI.nextSteps(rows) === null);
    ok('no logic module gives null', boot({ logic: false }).UI.nextSteps(rows) === null);
    const blind = boot({ sw: false }).UI.nextSteps(rows);
    ok('no schedule-window.js: nobody can be late, and nothing throws', !!blind && blind.late.length === 0 && blind.rest.length === rows.length);

    // who gets the Change button: the rule the Call Center's own owner-only setting uses (canSetAutoBrief)
    const matrix = [
      ['a solo owner (no role, no company claim)', { claims: {} }, true],
      ['an owner whose company is their own uid', { claims: { role: 'owner', companyId: 'U' } }, true],
      ['an "owner" claim on someone else\'s company', { claims: { role: 'owner', companyId: 'C1' } }, false],
      ['a platform admin', { claims: { role: 'admin' } }, true],
      ['a company_admin of this company', { claims: { role: 'company_admin', companyId: 'C1' } }, true],
      ['a company_admin with no company', { claims: { role: 'company_admin' } }, false],
      ['a manager', { claims: { role: 'manager', companyId: 'C1' } }, false],
      ['a sales rep', { claims: { role: 'sales_rep', companyId: 'C1' } }, false],
      ['a rep with no role on another company', { claims: { companyId: 'C1' } }, false],
      ['claims not loaded yet', { claims: null }, false],
      ['claims undefined', { claims: undefined }, false],
      ['nobody signed in', { claims: {}, user: null }, false],
    ];
    matrix.forEach(([who, o, may]) => {
      const r = boot(o).UI.nextSteps(rows);
      ok(who + ': ' + (may ? 'the Change button' : 'the line only, no Change button'), !!r && !!headOf(r).$('.lw-strip') && !!headOf(r).$('[data-lw="edit"]') === may && headOf(r).$$('[data-lw-in]').length === 0);
    });
  });

  await block('11. the real Call Center view: the heading, and the late rows above the note', async () => {
    const mk = () => leadSet().concat([PAT()]);
    const t = boot({ view: true, leads: mk, calls: [patCall()] });
    await show(t);
    const list = listOf(t);
    ok('the list: the line, the heading, the late rows longest first, then the note and everyone else',
      same(list, ['strip', 'heading', 'row L:L2', 'row c_cb', 'row L:L1', 'note', 'row L:W1', 'row L:A1', 'row L:IMP']), JSON.stringify(list));
    const doc = K.parseTags(t.html());
    ok('the heading counts them: Uncontacted > 15 min (3)', text1(doc.$('.cc-list .lw-h')) === 'Uncontacted > 15 min (3)', text1(doc.$('.cc-list .lw-h')));
    ok('the note is the one the tab always had, word for word', text1(doc.$('.cc-rescue-note')) === 'Everyone with a next step, most pressing first. Each button opens the CRM\'s own screen; nothing is sent until you confirm it.');
    ok('the tab still counts every row (6)', text1(doc.$('#ccTab-nextsteps .cc-count')) === '6', text1(doc.$('#ccTab-nextsteps .cc-count')));
    const ref = boot({ view: true, reference: true, leads: mk, calls: [patCall()] });
    await show(ref);
    ok('control: with the old branch put back the same window draws the old list (no line, no heading, the old order)',
      same(listOf(ref), ['note', 'row c_cb', 'row L:W1', 'row L:L1', 'row L:L2', 'row L:A1', 'row L:IMP']), JSON.stringify(listOf(ref)));
    const l2 = rowChip(t, 'L:L2'), pat = rowChip(t, 'c_cb'), w1 = rowChip(t, 'L:W1'), a1 = rowChip(t, 'L:A1');
    ok('each row carries its chip in .cc-row-top (painted after the view drew)', !!l2 && l2.className === 'lw-chip lw-late' && words(l2) === 'Waiting 3 h' && !!w1 && w1.className === 'lw-chip lw-waiting' && !!a1 && a1.textContent === 'Answered in 4 min');
    ok('a row that stands on a call finds its lead through the loaded calls', !!pat && pat.className === 'lw-chip lw-late' && words(pat) === 'Waiting 50 min', words(pat));
    ok('an untimed lead\'s row has no chip', rowChip(t, 'L:IMP') === null && !!rowEl(t, 'L:IMP'));
    const tops = ['c_cb', 'L:L2', 'L:L1', 'L:W1'].map((id) => rowEl(t, id).querySelector('.cc-row-top').children.map((e) => String(e.className || '').split(' ')[0]));
    ok('the chip sits beside the name, ahead of the due line', tops.every((o) => o[0] === 'pc-who' && o[1] === 'lw-chip' && (o.length === 2 || (o.length === 3 && o[2] === 'cc-next-due'))) && tops.some((o) => o.length === 3), JSON.stringify(tops));
    ok('the name the view reads back for its button labels is untouched', rowEl(t, 'L:L2').querySelector('.pc-who').textContent === 'Lou Later' && rowEl(t, 'L:L2').querySelector('.pc-who').children.length === 1);
    ok('the count beside Call Center is 3', pillShows(t) === '3', String(pillShows(t)));
    t.quiet();
    ok('...and the page is quiet again after the chips went on', t.settle() === 0 && t.log.length === 0);

    const lateOnly = boot({ view: true, leads: () => leadSet().slice(1, 3) });
    await show(lateOnly);
    ok('everyone late: the line, the heading and the rows; no note, no "nothing to do" line', same(listOf(lateOnly), ['strip', 'heading', 'row L:L2', 'row L:L1']), JSON.stringify(listOf(lateOnly)));
    const nobody = boot({ view: true, leads: () => [] });
    await show(nobody);
    ok('nobody at all: the line, then the tab\'s own empty line', same(listOf(nobody), ['strip', 'other:cc-empty']) && /No next steps right now\./.test(nobody.html()), JSON.stringify(listOf(nobody)));

    const many = (late, fresh) => () => Array.from({ length: late }, (_, i) => ({ id: 'N' + i, firstName: 'N' + i, stage: 'new', createdAt: NOW - (20 + i) * MIN }))
      .concat(Array.from({ length: fresh }, (_, i) => ({ id: 'F' + i, firstName: 'F' + i, stage: 'new', createdAt: NOW - MIN })));
    const cap = boot({ view: true, leads: many(5, 65) });
    await show(cap);
    const cl = listOf(cap);
    ok('70 rows: still 60 drawn, the 5 late ones first (longest wait on top), then the note',
      cl.filter((x) => x.indexOf('row ') === 0).length === 60 && same(cl.slice(0, 8), ['strip', 'heading', 'row L:N4', 'row L:N3', 'row L:N2', 'row L:N1', 'row L:N0', 'note']) && cl[cl.length - 1] === 'other:cc-empty' && /Showing the top 60 of 70\./.test(cap.html()), JSON.stringify(cl.slice(0, 9)));
    const flood = boot({ view: true, leads: many(65, 5) });
    await show(flood);
    const fl = listOf(flood);
    ok('65 late rows: the first 60 of them fill the list, and it still says there are more', fl.filter((x) => x.indexOf('row ') === 0).length === 60 && fl[2] === 'row L:N64' && fl.indexOf('row L:F0') === -1 && /Showing the top 60 of 70\./.test(flood.html()) && text1(K.parseTags(flood.html()).$('.lw-h')) === 'Uncontacted > 15 min (65)', JSON.stringify(fl.slice(0, 4)));

    const allLate = boot({ view: true, leads: many(65, 0) });
    await show(allLate);
    const al = listOf(allLate);
    ok('65 late rows and nobody else: 60 drawn, no note, and it still says there are more', al.filter((x) => x.indexOf('row ') === 0).length === 60 && al.indexOf('note') === -1 && al[al.length - 1] === 'other:cc-empty' && /Showing the top 60 of 65\./.test(allLate.html()), JSON.stringify(al.slice(-2)));

    // The note belongs over the rows it introduces: when the late group alone fills the 60 rows there are none under it.
    ok('65 late rows and 5 more: the late rows fill the list, so the note does not stand over nothing', fl.indexOf('note') === -1 && fl[fl.length - 1] === 'other:cc-empty', JSON.stringify(fl.slice(-3)));
    const exact = boot({ view: true, leads: many(60, 1) });
    await show(exact);
    const ex = listOf(exact);
    ok('exactly 60 late rows and one more: 60 drawn, no note, and it says there is one more', ex.filter((x) => x.indexOf('row ') === 0).length === 60 && ex.indexOf('note') === -1 && ex[ex.length - 1] === 'other:cc-empty' && /Showing the top 60 of 61\./.test(exact.html()), JSON.stringify(ex.slice(-3)));
    const room = boot({ view: true, leads: many(59, 1) });
    await show(room);
    const rm = listOf(room);
    ok('59 late rows and one more: the note comes back, over that one row, and nothing says "more"', same(rm.slice(-2), ['note', 'row L:F0']) && rm.filter((x) => x.indexOf('row ') === 0).length === 60 && !/Showing the top/.test(room.html()), JSON.stringify(rm.slice(-3)));

    // A customer who asked not to be contacted is on no reply clock: no chip, not in the group, not in the count.
    const dncLeads = () => leadSet().concat([
      { id: 'DNC', firstName: 'Dee', lastName: 'Noreach', stage: 'new', createdAt: NOW - 90 * MIN, doNotContact: true, phone: '(513) 555-0301' },
      { id: 'DNC2', firstName: 'Dan', lastName: 'Stop', stage: 'new', createdAt: NOW - 80 * MIN, dnc: true, phone: '(513) 555-0302' }]);
    const dnc = boot({ view: true, leads: dncLeads });
    await show(dnc);
    const dl = listOf(dnc);
    ok('Do Not Contact leads: their rows stay in the tab, below the note, with no chip', !!rowEl(dnc, 'L:DNC') && !!rowEl(dnc, 'L:DNC2') && rowChip(dnc, 'L:DNC') === null && rowChip(dnc, 'L:DNC2') === null &&
      dl.indexOf('row L:DNC') > dl.indexOf('note') && dl.indexOf('row L:DNC2') > dl.indexOf('note'), JSON.stringify(dl));
    ok('...and the heading and the count beside Call Center still say 2, the two who can be reached',
      text1(K.parseTags(dnc.html()).$('.cc-list .lw-h')) === 'Uncontacted > 15 min (2)' && pillShows(dnc) === '2', text1(K.parseTags(dnc.html()).$('.cc-list .lw-h')) + ' / ' + pillShows(dnc));
    const dncPage = boot({ cards: ['DNC', 'DNC2', 'L1'], leads: dncLeads });
    ok('...and no card on the board, the list or the phone wears a chip for them (L1 still does)', SURFACES.every((where) => !chipOn(dncPage, where, 'DNC') && !chipOn(dncPage, where, 'DNC2') && !!chipOn(dncPage, where, 'L1')));

    const cx = boot({ view: true, compact: true, leads: mk, calls: [patCall()] });
    await show(cx);
    ok('the compact layout draws the same list', same(listOf(cx), list), JSON.stringify(listOf(cx)));
    await show(t, 'all');
    ok('another tab has no reply clock line and no heading', !/lw-strip|lw-h\b/.test(t.html()) && t.draws() > 0);
  });

  await block('12. with the module absent, off or broken, the view draws the same bytes as before', async () => {
    const mk = () => leadSet().concat([PAT()]);
    const draw = async (o, prep) => {
      const t = boot(Object.assign({ view: true, leads: mk, calls: [patCall()] }, o));
      await t.CC.reload();
      if (prep) prep(t);
      t.CC.setFilter('nextsteps');
      return t;
    };
    const absent = { ui: false, logic: false };
    const fixtures = [
      ['call rows and lead rows', {}, null, /data-cc-nrow="c_cb"[\s\S]*data-cc-nrow="L:W1"/],
      ['the compact layout', { compact: true }, null, /cc-compact[\s\S]*data-cc-nrow="L:L2"/],
      ['nobody to list', { leads: () => [], calls: [] }, null, /No next steps right now\./],
      ['a search that matches nobody', {}, (t) => { t.CC._state.q = 'zzzz'; }, /No one matches\./],
      ['a search that matches one', {}, (t) => { t.CC._state.q = 'later'; }, /data-cc-nrow="L:L2"/],
      ['more than 60 rows', { leads: () => Array.from({ length: 70 }, (_, i) => ({ id: 'N' + i, firstName: 'N' + i, stage: 'new', createdAt: NOW - (1 + i) * MIN })), calls: [] }, null, /Showing the top 60 of 70\./],
      ['a row opened', {}, (t) => { t.CC._state.nextOpen = 'L:L1'; }, /is-open/],
      ['the snooze choices open', {}, (t) => { t.CC._state.nextSnooze = 'L:L1'; }, /cc-nsnooze/],
      ['the date box open', {}, (t) => { t.CC._state.nextSched = 'L:L1'; }, /data-cc-next-when="L:L1"/],
      ['a viewer', { claims: { role: 'viewer', companyId: 'C1' } }, null, /cc-wrap/],
    ];
    for (const [name, o, prep, shows] of fixtures) {
      const now = await draw(Object.assign({}, absent, o), prep), was = await draw(Object.assign({ reference: true }, absent, o), prep);
      ok('module absent, ' + name + ': byte for byte what main draws', now.html().length > 200 && shows.test(now.html()) && now.html() === was.html(), now.html().length + ' vs ' + was.html().length + ' bytes');
    }
    const main = (await draw(Object.assign({ reference: true }, absent))).html();
    ok('control: the comparison is against a real list (the note and six rows)', /cc-rescue-note/.test(main) && main.split('data-cc-nrow=').length === 7);
    ok('the module loaded but the flag is false: the same bytes', (await draw({ flag: false })).html() === main);
    ok('the module loaded but the logic file is missing: the same bytes', (await draw({ logic: false })).html() === main);
    ok('nextSteps throws: the same bytes, and the list still draws', (await draw(absent, (t) => { t.ctx.NBDLeadWaitUI = { nextSteps() { throw new Error('boom'); } }; })).html() === main);
    ok('nextSteps answers nothing: the same bytes', (await draw(absent, (t) => { t.ctx.NBDLeadWaitUI = { nextSteps() { return undefined; } }; })).html() === main);
    ok('a NBDLeadWaitUI with no nextSteps: the same bytes', (await draw(absent, (t) => { t.ctx.NBDLeadWaitUI = {}; })).html() === main);
    // The loader is the one call the view makes that is not inside the module: asking it must never take the list down.
    let asks = 0, thrown = null, why = '';
    try {
      thrown = await draw(Object.assign({ loader: true }, absent), (t) => {
        t.ctx.ScriptLoader.bundles.leadwait = BUNDLE.slice();
        t.ctx.ScriptLoader.loadBundle = () => { asks++; throw new Error('offline'); };
      });
    } catch (e) { why = String((e && e.message) || e); }
    ok('the loader throws when it is asked for the module: the same bytes, and the list still draws', !!thrown && thrown.html() === main, why || (thrown && thrown.html().length) + ' vs ' + main.length);
    if (thrown) {
      thrown.CC.setFilter('nextsteps');
      ok('...and a throw counts as a failed ask: the next draw asks again', asks === 2 && thrown.html() === main, String(asks));
    }
    // and with the screen file in but the logic file missing, the view does not hand it the list
    let used = 0;
    const noLogic = await draw(absent, (t) => { t.ctx.NBDLeadWaitUI = { nextSteps() { used++; return { head: '<div class="lw-h">X</div>', late: [], rest: [] }; } }; });
    ok('a screen with no logic behind it is not asked to split the list', used === 0 && noLogic.html() === main, 'asked ' + used + ' times');
    const withIt = await draw({});
    ok('control: with the module on, the bytes differ (the heading is there)', withIt.html() !== main && /lw-h/.test(withIt.html()));
    const gone = await draw(absent);
    gone.settle();
    ok('module absent: no chip, no count anywhere on the page', allChips(gone).length === 0 && gone.d.querySelectorAll('.lw-nav').length === 0);
  });

  await block('13. loading: home-strips.js registers the bundle; the Call Center asks for it by name', async () => {
    const strips = (SL) => {
      const dom = K.makeDom(), clock = K.fakeClock(NOW);
      const g = { document: dom.document, Date: clock.Date, setTimeout: clock.setTimeout, setInterval: clock.setInterval, clearTimeout: clock.clearTimeout, clearInterval: clock.clearInterval,
        addEventListener() {}, removeEventListener() {}, MutationObserver: class { observe() {} }, requestAnimationFrame() {}, _leadsLoaded: false };
      if (SL) g.ScriptLoader = SL;
      return K.loadInVm([P.strips], g);
    };
    const stub = (extra) => Object.assign({ bundles: {}, calls: [], loadBundle(name) { this.calls.push(name); return Promise.resolve(); } }, extra || {});
    const a = stub(), ca = strips(a);
    ok('home-strips.js registers the lazy bundle "leadwait": the stylesheet, the logic, then the screen', same(JSON.parse(JSON.stringify(a.bundles.leadwait || null)), BUNDLE), JSON.stringify(a.bundles.leadwait));
    ok('...and asks for it once', same(a.calls, ['leadwait']), JSON.stringify(a.calls));
    ok('...and Home\'s strips still start', !!ca.NBDHomeStrips);
    ok('every file in the bundle exists', BUNDLE.every((e) => K.exists('docs/pro/' + e.replace(/\?.*$/, ''))));
    const b = stub({ bundles: { leadwait: ['js/somewhere-else.js?v=9'] } }); strips(b);
    ok('a registration already there is left alone (and still asked for)', same(JSON.parse(JSON.stringify(b.bundles.leadwait)), ['js/somewhere-else.js?v=9']) && same(b.calls, ['leadwait']));
    ok('no ScriptLoader: Home\'s strips start as before', !!strips(null).NBDHomeStrips);
    ok('a ScriptLoader with no bundle map: nothing is asked, nothing throws', (() => { const c = stub({ bundles: undefined }); return !!strips(c).NBDHomeStrips && c.calls.length === 0; })());
    ok('a loader that throws does not stop Home\'s strips', !!strips(stub({ loadBundle() { throw new Error('offline'); } })).NBDHomeStrips);

    // the Call Center: it never registers, it only asks, and only when home-strips has registered
    const lazy = { view: true, ui: false, logic: false, loader: true };
    const none = boot(lazy);
    await show(none); await flush();
    ok('bundle not registered: the view never asks for it', none.ctx.ScriptLoader.calls.indexOf('leadwait') === -1 && none.ctx.ScriptLoader.calls.indexOf('contactlabels') !== -1, JSON.stringify(none.ctx.ScriptLoader.calls));
    ok('...and draws the list as before', same(listOf(none).slice(0, 2), ['note', 'row L:W1']));

    const t = boot(lazy);
    t.ctx.ScriptLoader.bundles.leadwait = BUNDLE.slice();
    await t.CC.reload();
    ok('opening another tab does not ask for it', t.ctx.ScriptLoader.calls.indexOf('leadwait') === -1);
    t.CC.setFilter('nextsteps'); t.CC.setFilter('nextsteps'); t.CC.setFilter('nextsteps');
    ok('Next steps asks once, however often it draws while the files are on their way', t.ctx.ScriptLoader.calls.filter((x) => x === 'leadwait').length === 1 && listOf(t)[0] === 'note', JSON.stringify(t.ctx.ScriptLoader.calls));
    await flush(); t.settle();
    ok('the files arrive: the view draws itself again, now with the heading', !!t.UI && same(listOf(t).slice(0, 4), ['strip', 'heading', 'row L:L2', 'row L:L1']), JSON.stringify(listOf(t)));
    ok('...and the rows get their chips', !!rowChip(t, 'L:L2') && words(rowChip(t, 'L:L2')) === 'Waiting 3 h');
    ok('it does not ask again once the module is in', (t.CC.setFilter('nextsteps'), t.ctx.ScriptLoader.calls.filter((x) => x === 'leadwait').length === 1));

    const flaky = boot(lazy);
    flaky.ctx.ScriptLoader.bundles.leadwait = BUNDLE.slice();
    flaky.ctx.ScriptLoader.failNext = 1;
    await show(flaky); await flush();
    ok('a fetch that never arrives: the list stays as before', !flaky.UI && listOf(flaky)[0] === 'note' && flaky.ctx.ScriptLoader.calls.filter((x) => x === 'leadwait').length === 1);
    flaky.CC.setFilter('nextsteps');
    ok('...and the next draw asks again', flaky.ctx.ScriptLoader.calls.filter((x) => x === 'leadwait').length === 2);
    await flush(); flaky.settle();
    ok('...which brings the heading', !!flaky.UI && listOf(flaky)[1] === 'heading', JSON.stringify(listOf(flaky).slice(0, 3)));

    // The three files are three requests. When only the middle one (the logic) is lost, the screen file still runs and the
    // module's global is there, but nothing it draws can work: the next draw must ask for the missing file, not take the
    // screen file for the whole bundle.
    const half = boot(lazy);
    half.ctx.ScriptLoader.bundles.leadwait = BUNDLE.slice();
    half.ctx.ScriptLoader.dropOnce = [BUNDLE[1]];
    await show(half); await flush(); half.settle();
    const askedHalf = () => half.ctx.ScriptLoader.calls.filter((x) => x === 'leadwait').length;
    ok('the logic request is lost: the screen file runs without it, and the list is as before', !!half.UI && !half.ctx.NBDLeadWait && listOf(half)[0] === 'note' && askedHalf() === 1, JSON.stringify([!!half.UI, !!half.ctx.NBDLeadWait, listOf(half).slice(0, 2), askedHalf()]));
    ok('...nothing is drawn from a module that has no logic: no chip on a card, no count', allChips(half).length === 0 && !pillShows(half));
    half.CC.setFilter('nextsteps');
    ok('...and the next draw asks for the bundle again', askedHalf() === 2, String(askedHalf()));
    await flush(); half.settle();
    ok('...which brings the logic, and then the heading and the chips', !!half.ctx.NBDLeadWait && listOf(half)[1] === 'heading' && !!rowChip(half, 'L:L2'), JSON.stringify(listOf(half).slice(0, 3)));
    ok('...and then it stops asking', (half.CC.setFilter('nextsteps'), askedHalf() === 2));
    const stuck = boot(lazy);
    stuck.ctx.ScriptLoader.bundles.leadwait = BUNDLE.slice();
    stuck.ctx.ScriptLoader.dropOnce = [BUNDLE[1], BUNDLE[1], BUNDLE[1]];
    await show(stuck); await flush(); stuck.settle();
    stuck.CC.setFilter('nextsteps'); await flush(); stuck.settle();
    ok('a file that keeps failing is asked for once per draw, never in a loop', stuck.ctx.ScriptLoader.calls.filter((x) => x === 'leadwait').length === 2 && !stuck.ctx.NBDLeadWait, JSON.stringify(stuck.ctx.ScriptLoader.calls.filter((x) => x === 'leadwait')));

    const away = boot(lazy);
    away.ctx.ScriptLoader.bundles.leadwait = BUNDLE.slice();
    await show(away);
    away.CC.setFilter('all');
    const n = away.draws();
    await flush(); away.settle();
    ok('the files arrive after the user left the tab: the view is not drawn again', away.draws() === n && !!away.UI, n + ' then ' + away.draws());
  });

  await block('14. the reply clock setting: opening it, typing, cancelling', async () => {
    const t = boot({ view: true });
    await show(t);
    ok('Next steps shows the line and a Change button to an owner', !!t.q('.lw-strip') && !!t.q('[data-lw="edit"]') && /^Reply clock: 15 min, 7:00 AM to 8:00 PM ET\./.test(t.q('.lw-strip').textContent), t.q('.lw-strip') && t.q('.lw-strip').textContent);
    t.click(t.q('[data-lw="edit"]'));
    let doc = K.parseTags(t.html());
    const sla = doc.$('[data-lw-in="sla"]');
    const open = doc.$('[data-lw-in="open"]');
    const close = doc.$('[data-lw-in="close"]');
    ok('Change opens the editor inside the line', !!sla && !!open && !!close && !!doc.$('.lw-strip [data-lw-in="sla"]'));
    ok('minutes: a native number box, 1 to 1440 in steps of 1, the number pad on a phone, the stored value in it',
      !!sla && sla.tag === 'input' && sla.attr('type') === 'number' && sla.attr('min') === '1' && sla.attr('max') === '1440' && sla.attr('step') === '1' && sla.attr('inputmode') === 'numeric' && sla.attr('value') === '15');
    ok('hours: two native time boxes, 07:00 and 20:00', !!open && open.tag === 'input' && open.attr('type') === 'time' && open.attr('value') === '07:00' && !!close && close.attr('type') === 'time' && close.attr('value') === '20:00');
    ok('each box has a visible label tied to it', [sla, open, close].every((box) => { const lab = box && box.attr('id') ? doc.$('label[for="' + box.attr('id') + '"]') : null; return !!lab && text1(lab).length > 2; }));
    ok('Save and Cancel are real buttons', ['save', 'cancel'].every((a) => { const b = doc.$('[data-lw="' + a + '"]'); return !!b && b.tag === 'button' && b.attr('type') === 'button'; }));
    ok('none of it carries data-cc (the view\'s own click handler stays out of it)', doc.$$('[data-lw], [data-lw-in]').length === 5 && doc.$$('[data-lw], [data-lw-in]').every((e) => !e.has('data-cc')));
    ok('a status line, and no Change button while it is open', !!doc.$('.lw-strip [role="status"]') && !doc.$('[data-lw="edit"]'));
    ok('the list is still drawn underneath', same(listOf(t).slice(0, 4), ['strip', 'heading', 'row L:L2', 'row L:L1']));
    ok('focus lands on the first box', t.d.activeElement === t.q('[data-lw-in="sla"]') && t.d.activeElement !== null);
    ok('nothing was saved by opening it', t.co.saves.length === 0 && t.co.asks === 0);

    t.type(t.q('[data-lw-in="sla"]'), '45');
    t.type(t.q('[data-lw-in="open"]'), '08:00');
    t.CC.setFilter('nextsteps');   // the view draws itself again (any tap in the Call Center does this)
    doc = K.parseTags(t.html());
    ok('what was typed survives the view drawing itself again', doc.$('[data-lw-in="sla"]').attr('value') === '45' && doc.$('[data-lw-in="open"]').attr('value') === '08:00' && doc.$('[data-lw-in="close"]').attr('value') === '20:00');
    t.type(t.q('[data-lw-in="sla"]'), '"><img src=x onerror=alert(1)>');
    t.CC.setFilter('nextsteps');
    doc = K.parseTags(t.html());
    ok('typed markup comes back as text in the box, never as markup', doc.$$('img').length === 0 && doc.$('[data-lw-in="sla"]').attr('value') === '"><img src=x onerror=alert(1)>');
    t.click(t.q('[data-lw="cancel"]'));
    ok('Cancel closes it, saves nothing, and puts focus back on Change', !t.q('[data-lw-in="sla"]') && !!t.q('[data-lw="edit"]') && t.co.saves.length === 0 && t.d.activeElement === t.q('[data-lw="edit"]'));
    t.click(t.q('[data-lw="edit"]'));
    ok('opening it again starts from what is stored, not from what was typed', t.q('[data-lw-in="sla"]').getAttribute('value') === '15' && t.q('[data-lw-in="open"]').getAttribute('value') === '07:00');

    // what it refuses: each row starts from a good form, changes one thing and taps Save
    const refuses = [
      [{ sla: '' }, /Reply within/, 'sla'], [{ sla: ' ' }, /Reply within/, 'sla'], [{ sla: '0' }, /Reply within/, 'sla'], [{ sla: '1441' }, /1 to 1440/, 'sla'], [{ sla: '15.5' }, /Reply within/, 'sla'],
      [{ sla: 'abc' }, /Reply within/, 'sla'], [{ sla: '-3' }, /Reply within/, 'sla'], [{ sla: '1e2' }, /Reply within/, 'sla'],
      [{ open: '' }, /opening time/i, 'open'], [{ open: '25:00' }, /opening time/i, 'open'], [{ close: '' }, /closing time/i, 'close'], [{ close: '8pm' }, /closing time/i, 'close'],
      [{ open: '09:00', close: '08:00' }, /after/i, 'close'], [{ open: '09:00', close: '09:00' }, /after/i, 'close'],
    ];
    for (const [typed, says, at] of refuses) {
      const form = Object.assign({ sla: '20', open: '07:00', close: '20:00' }, typed);
      Object.keys(form).forEach((k) => t.type(t.q('[data-lw-in="' + k + '"]'), form[k]));
      const drawn = t.draws();
      t.click(t.q('[data-lw="save"]')); await flush();
      const line = t.q('[data-lw-status]');
      ok('refused: ' + JSON.stringify(typed) + ' names the field, puts focus on it and saves nothing', !!line && says.test(line.textContent) && t.d.activeElement === t.q('[data-lw-in="' + at + '"]') &&
        t.co.saves.length === 0 && t.co.writes.length === 0 && !!t.q('[data-lw-in="sla"]') && t.draws() === drawn, line && line.textContent);
    }
    const typedClose = t.q('[data-lw-in="close"]');
    typedClose.value = '21:15'; K.fire(t.dom, typedClose, 'change');   // a picker that only reports when it closes
    t.CC.setFilter('nextsteps');
    ok('a change event keeps what was picked too, and the refusal stays on the line through a redraw', t.q('[data-lw-in="close"]').getAttribute('value') === '21:15' && /after/i.test(t.q('[data-lw-status]').textContent));
    ok('none of those reached the tenant check either', t.co.asks === 0);
    ok('the line still shows the stored clock', /^Reply clock: 15 min, 7:00 AM to 8:00 PM ET\./.test(t.q('.lw-strip').textContent));

    const rep = boot({ view: true, claims: { role: 'sales_rep', companyId: 'C1' } });
    await show(rep);
    ok('a sales rep sees the line but no Change button', !!rep.q('.lw-strip') && !rep.q('[data-lw="edit"]') && same(listOf(rep).slice(0, 2), ['strip', 'heading']));
    const forged = rep.d.createElement('button'); forged.setAttribute('data-lw', 'edit'); rep.mount.appendChild(forged);
    const before = rep.draws();
    rep.click(forged);
    ok('...and a forged Change does nothing for them', !rep.q('[data-lw-in="sla"]') && rep.draws() === before);
    const forgedSave = rep.d.createElement('button'); forgedSave.setAttribute('data-lw', 'save'); rep.mount.appendChild(forgedSave);
    rep.click(forgedSave); await flush();
    ok('...nor does a forged Save', rep.co.saves.length === 0 && rep.co.asks === 0);
    const vw = boot({ view: true, claims: { role: 'viewer', companyId: 'C1' } });
    await show(vw);
    ok('a viewer sees no line at all', !vw.q('.lw-strip') && !vw.q('[data-lw]'));
    const outside = t.d.createElement('button'); outside.setAttribute('data-lw', 'cancel'); t.d.querySelector('#view-crm').appendChild(outside);
    t.click(outside);
    ok('a data-lw button outside the Call Center is not this module\'s', !!t.q('[data-lw-in="sla"]'));

    const cold = boot({ view: true, profileLoaded: false });
    await show(cold);
    cold.click(cold.q('[data-lw="edit"]'));
    ok('the company profile has not loaded: Change does not open the editor, and says why', !cold.q('[data-lw-in="sla"]') && /still loading/i.test(cold.q('[data-lw-status]').textContent), cold.q('[data-lw-status]') && cold.q('[data-lw-status]').textContent);
  });

  await block('15. the reply clock setting: the save, and the tenant checks around it', async () => {
    /** Open the editor in a fresh window and type a form into it. */
    const editing = async (o, form) => {
      const t = boot(Object.assign({ view: true }, o));
      await show(t);
      t.click(t.q('[data-lw="edit"]'));
      const f = Object.assign({ sla: '45', open: '08:00', close: '18:30' }, form);
      Object.keys(f).forEach((k) => t.type(t.q('[data-lw-in="' + k + '"]'), f[k]));
      return t;
    };
    // A message that follows a redraw is written a beat later: the status line is a new element then, and a screen
    // reader only announces a change to a line it already knows. So each save lets that beat pass before it reads.
    const save = async (t) => { t.click(t.q('[data-lw="save"]')); await flush(); t.clock.tick(100); t.settle(); };
    const says = (t) => { const line = t.q('[data-lw-status]'); return line ? line.textContent : ''; };
    /** What a box shows: what was typed into it, or (after a redraw) the value it was drawn with. */
    const boxHolds = (el) => (!el ? null : typeof el.value === 'string' ? el.value : el.getAttribute('value'));

    const t = await editing({});
    const leadsBefore = JSON.stringify(t.leads);
    t.click(t.q('[data-lw="save"]'));
    ok('while the save is out the line says so, and the boxes stay as typed', says(t) === 'Saving...' && boxHolds(t.q('[data-lw-in="sla"]')) === '45' && t.co.saves.length === 0);
    await flush();
    const fresh = t.q('[data-lw-status]');
    ok('the save lands: the list is drawn again with the editor closed and an empty status line', !t.q('[data-lw-in="sla"]') && !!fresh && fresh.textContent === '');
    t.clock.tick(100); t.settle();
    ok('...and a beat later that same line says Saved (a change to a line already on the page, so it is announced)', t.q('[data-lw-status]') === fresh && fresh.textContent === 'Saved.', fresh && fresh.textContent);
    ok('ONE save through _saveCompanyProfile: the whole leadWait map and nothing else', t.co.saves.length === 1 && same(t.co.saves[0], { leadWait: { slaMinutes: 45, openMin: 480, closeMin: 1110 } }), JSON.stringify(t.co.saves));
    ok('it landed on this tenant\'s profile', t.co.writes.length === 1 && t.co.writes[0].company === 'U' && same(t.ctx._companyProfile.leadWait, { slaMinutes: 45, openMin: 480, closeMin: 1110 }));
    ok('the editor closed and the line shows the new clock', !t.q('[data-lw-in="sla"]') && !!t.q('[data-lw="edit"]') && /^Reply clock: 45 min, 8:00 AM to 6:30 PM ET\./.test(t.q('.lw-strip').textContent), t.q('.lw-strip').textContent);
    ok('it says Saved, and focus is back on Change', /^Saved\./.test(says(t)) && t.d.activeElement === t.q('[data-lw="edit"]'), says(t));
    ok('the list regrouped under the new limit: only L2 is past 45 minutes', same(listOf(t).slice(0, 4), ['strip', 'heading', 'row L:L2', 'note']) && text1(K.parseTags(t.html()).$('.lw-h')) === 'Uncontacted > 45 min (1)', JSON.stringify(listOf(t).slice(0, 5)));
    ok('the chips and the count repainted: L1 is back inside the limit', chipOn(t, 'board', 'L1').className === 'lw-chip lw-waiting' && / 45 min, 8:00 AM to 6:30 PM ET\./.test(chipOn(t, 'board', 'L1').getAttribute('title')) && pillShows(t) === '1');
    ok('no lead was written and nothing else went out', JSON.stringify(t.leads) === leadsBefore && t.sp.update.calls.length + t.sp.set.calls.length + t.sp.fetch.calls.length + t.sp.callable.calls.length === 0);

    const mid = await editing({}, { sla: '15', open: '06:00', close: '00:00' });
    await save(mid);
    ok('a closing time of 00:00 means midnight, the end of the day (1440)', same(mid.co.saves, [{ leadWait: { slaMinutes: 15, openMin: 360, closeMin: 1440 } }]) && /^Reply clock: 15 min, 6:00 AM to midnight ET\./.test(mid.q('.lw-strip').textContent), JSON.stringify(mid.co.saves) + ' ' + mid.q('.lw-strip').textContent);
    mid.click(mid.q('[data-lw="edit"]'));
    ok('...and it comes back as 00:00 in the box', mid.q('[data-lw-in="close"]').getAttribute('value') === '00:00' && mid.q('[data-lw-in="open"]').getAttribute('value') === '06:00');

    const twice = await editing({});
    twice.click(twice.q('[data-lw="save"]')); twice.click(twice.q('[data-lw="save"]'));
    await flush();
    ok('a double tap on Save saves once', twice.co.saves.length === 1 && twice.co.writes.length === 1, String(twice.co.saves.length));
    const filled = await editing({});
    filled.q('[data-lw-in="sla"]').value = '50';   // the browser or a form filler changed the box: no input event
    await save(filled);
    ok('a box that changed without an input event is still what gets saved (the boxes are read at Save)', same(filled.co.saves, [{ leadWait: { slaMinutes: 50, openMin: 480, closeMin: 1110 } }]), JSON.stringify(filled.co.saves));
    const quit = await editing({});
    quit.click(quit.q('[data-lw="save"]')); quit.click(quit.q('[data-lw="cancel"]'));
    await flush(); quit.clock.tick(100); quit.settle();
    ok('Cancel while the company check is still out: nothing is saved, and it does not say Saved', quit.co.saves.length === 0 && quit.co.writes.length === 0 && !quit.q('[data-lw-in="sla"]') && says(quit) === '', says(quit));

    // the tenant checks: every one of these must write nothing
    const moved = await editing({});
    moved.co.company = 'OTHER';   // the profile in memory is now another company's
    await save(moved);
    ok('the loaded company changed while the editor was open: nothing is written', moved.co.saves.length === 0 && moved.co.writes.length === 0 && moved.ctx._companyProfile.leadWait === undefined);
    ok('...it says so and closes', /Nothing was saved/.test(says(moved)) && !moved.q('[data-lw-in="sla"]'), says(moved));
    const other = await editing({});
    other.co.resolved = 'OTHER';   // the signed-in account now resolves to another company
    await save(other);
    ok('the account resolves to another company: nothing is written', other.co.saves.length === 0 && other.co.writes.length === 0 && other.co.asks === 1 && /Nothing was saved/.test(says(other)), says(other));
    const nobody = await editing({});
    nobody.co.resolved = null;
    await save(nobody);
    ok('no company resolves (auth not ready): nothing is written', nobody.co.saves.length === 0 && nobody.co.writes.length === 0);
    const thrown = await editing({});
    thrown.co.resolveThrows = true;
    await save(thrown);
    ok('the company check throws: nothing is written, and it says it could not save', thrown.co.saves.length === 0 && /Could not save|Nothing was saved/.test(says(thrown)), says(thrown));
    const unloaded = await editing({});
    unloaded.ctx._companyProfileLoaded = false;
    await save(unloaded);
    ok('the profile is no longer loaded: nothing is written', unloaded.co.saves.length === 0 && unloaded.co.writes.length === 0 && unloaded.co.asks === 0);
    const demoted = await editing({});
    demoted.ctx._userClaims = { role: 'sales_rep', companyId: 'U' };
    await save(demoted);
    ok('the role changed to one that may not edit: nothing is written', demoted.co.saves.length === 0 && demoted.co.asks === 0 && /Only an owner or company admin/.test(says(demoted)), says(demoted));
    const early = await editing({});
    early.ctx._userClaims = null;
    await save(early);
    ok('claims gone (not loaded): read-only, nothing is written', early.co.saves.length === 0 && early.co.asks === 0);

    const swap = await editing({}, { sla: '99' });
    swap.co.company = 'B'; swap.ctx._companyProfile = { leadWait: { slaMinutes: 20, openMin: 420, closeMin: 1200 } };
    swap.win('nbd:company-profile-loaded'); swap.clock.tick(300); swap.settle();
    ok('another company\'s profile lands: the open editor is dropped at once', !swap.q('[data-lw-in="sla"]') && !!swap.q('[data-lw="edit"]') && /^Reply clock: 20 min, /.test(swap.q('.lw-strip').textContent), swap.q('.lw-strip').textContent);
    swap.click(swap.q('[data-lw="edit"]'));
    ok('...and opening it again shows that company\'s values, not what was typed for the other', swap.q('[data-lw-in="sla"]').getAttribute('value') === '20');
    await save(swap);
    ok('...and a save from there goes to that company', swap.co.writes.length === 1 && swap.co.writes[0].company === 'B' && same(swap.co.writes[0].payload, { leadWait: { slaMinutes: 20, openMin: 420, closeMin: 1200 } }), JSON.stringify(swap.co.writes));

    // what the save itself can answer
    const noop = await editing({ saveMode: 'noop' });
    await save(noop);
    ok('a save that returns without saving is reported as not saved', noop.co.saves.length === 1 && noop.co.writes.length === 0 && /did not save/i.test(says(noop)) && !/^Saved/.test(says(noop)), says(noop));
    ok('...the editor stays open with what was typed, and the line keeps the stored clock', boxHolds(noop.q('[data-lw-in="sla"]')) === '45' && boxHolds(noop.q('[data-lw-in="close"]')) === '18:30' && /^Reply clock: 15 min, /.test(noop.q('.lw-strip').textContent));
    noop.CC.setFilter('nextsteps');
    ok('...and both survive the list drawing itself again', noop.q('[data-lw-in="sla"]').getAttribute('value') === '45' && /did not save/i.test(says(noop)), says(noop));
    const nodb = await editing({});
    nodb.ctx.db = null;   // company-profile.js would keep the change in memory and write nothing
    await save(nodb);
    ok('no database connection: it does not call the save, and does not say Saved', nodb.co.saves.length === 0 && /Could not save/.test(says(nodb)) && nodb.ctx._companyProfile.leadWait === undefined, says(nodb));
    const denied = await editing({ saveMode: 'denied' });
    await save(denied);
    ok('the rules refuse the write: it says who may change it', says(denied) === 'Only an owner or company admin can change the reply clock.' && denied.co.writes.length === 0 && /^Reply clock: 15 min, /.test(denied.q('.lw-strip').textContent), says(denied));
    const offline = await editing({ saveMode: 'offline' });
    await save(offline);
    ok('the write fails: it says to check the connection, and the editor stays open', /^Could not save\. Check your connection/.test(says(offline)) && !!offline.q('[data-lw-in="sla"]') && offline.co.writes.length === 0, says(offline));
    offline.co.mode = 'ok';
    await save(offline);
    ok('...and trying again works', offline.co.writes.length === 1 && /^Saved\./.test(says(offline)) && !offline.q('[data-lw-in="sla"]'), says(offline));
    const missing = await editing({});
    missing.ctx._saveCompanyProfile = undefined;
    await save(missing);
    ok('no _saveCompanyProfile on the page: it says it could not save, nothing throws', /Could not save/.test(says(missing)) && missing.co.writes.length === 0, says(missing));
  });

  await block('15b. a save that lands late does not draw over a box the rep has moved on to, or take their cursor', async () => {
    const says = (t) => { const line = t.q('[data-lw-status]'); return line ? line.textContent : ''; };
    /** The editor open on a typed 45 and its save out on a slow connection, until land() lets it come back. */
    const out = async (o) => {
      const t = boot(Object.assign({ view: true }, o));
      await show(t);
      t.click(t.q('[data-lw="edit"]'));
      t.type(t.q('[data-lw-in="sla"]'), '45');
      t.co.gate = new Promise((r) => { t.release = r; });
      t.set = K.spy(t.CC.setFilter); t.CC.setFilter = t.set;
      t.click(t.q('[data-lw="save"]'));
      await flush();
      return t;
    };
    const land = async (t) => { t.release(); await flush(); t.clock.tick(100); t.settle(); };
    const leave = (t, box) => { box.blur(); K.fire(t.dom, box, 'focusout'); };

    // the rep has gone to the Search box while the save was out
    const a = await out({});
    const search = a.q('#ccSearch'); search.focus();
    const drawn = a.draws();
    await land(a);
    ok('the save lands and is stored: the profile holds the new clock', a.co.writes.length === 1 && a.ctx._companyProfile.leadWait.slaMinutes === 45);
    ok('the Search box keeps the cursor', a.d.activeElement === search);
    ok('the list is not drawn again under it', a.set.calls.length === 0 && a.draws() === drawn, a.set.calls.length + ' calls');
    ok('the line says Saved, where it already is', /^Saved\./.test(says(a)), says(a));
    ok('the chips and the count already use the new clock (L1 is back inside 45 minutes)', chipOn(a, 'board', 'L1').className === 'lw-chip lw-waiting' && pillShows(a) === '1', chipOn(a, 'board', 'L1').className + ' ' + pillShows(a));
    leave(a, search); a.clock.tick(3000); a.settle();
    ok('stepping out of the box draws the list, once: the editor closed, the new clock, regrouped', a.set.calls.length === 1 && !a.q('[data-lw-in="sla"]') && !!a.q('[data-lw="edit"]') && /^Reply clock: 45 min/.test(a.q('.lw-strip').textContent) && same(listOf(a).slice(0, 4), ['strip', 'heading', 'row L:L2', 'note']), a.set.calls.length + ' calls, ' + JSON.stringify(listOf(a)));
    ok('...and it does not pull the cursor onto Change', a.d.activeElement !== a.q('[data-lw="edit"]'));
    a.clock.tick(2 * MIN); a.settle();   // (L1 reaches the new 45 minute limit at the third minute: that would be a regroup of its own)
    ok('...and nothing more is owed after that', a.set.calls.length === 1);

    // a textarea somewhere in the view (a message being written)
    const b = await out({});
    const area = b.d.createElement('textarea'); b.mount.appendChild(area); area.focus();
    await land(b);
    ok('a textarea with the cursor is left alone as well: no draw, cursor kept', b.set.calls.length === 0 && b.d.activeElement === area && !!b.q('[data-lw-in="sla"]'));

    // nobody steps out with a focusout (the tab is left, or the page is scrolled): the next minute pays what is owed
    const c = await out({});
    c.q('#ccSearch').focus();
    await land(c);
    c.q('#ccSearch').blur();
    c.clock.tick(MIN); c.settle();
    ok('no focusout at all: the next minute tick draws it, once', c.set.calls.length === 1 && !c.q('[data-lw-in="sla"]'), c.set.calls.length + ' calls');

    // the Call Center draws the list itself first: nothing is owed any more
    const d = await out({});
    d.q('#ccSearch').focus();
    await land(d);
    d.q('#ccSearch').blur();
    d.CC.setFilter('nextsteps'); d.settle();
    const after = d.set.calls.length;
    K.fire(d.dom, d.q('#ccSearch'), 'focusout'); d.clock.tick(5000); d.clock.tick(MIN); d.settle();
    ok('a draw by the view itself pays the debt: no second draw', after === 1 && d.set.calls.length === 1 && !d.q('[data-lw-in="sla"]'), after + ' / ' + d.set.calls.length);

    // a button elsewhere had the cursor: the editor still has to close, but the cursor is not pulled onto Change
    const e = await out({});
    const done = e.q('[data-cc="ndone"]'); done.focus();
    await land(e);
    ok('a button elsewhere: the list is drawn (the editor must close) and the cursor is not pulled onto Change', e.set.calls.length === 1 && !e.q('[data-lw-in="sla"]') && e.d.activeElement !== e.q('[data-lw="edit"]'), e.set.calls.length + ' calls');

    // the control: the cursor is still in the editor's own box, or nowhere at all
    const g = await out({});
    g.q('[data-lw-in="sla"]').focus();
    await land(g);
    ok('control: the cursor in the editor\'s own box: drawn at once, Saved, and the cursor goes back to Change', g.set.calls.length === 1 && !g.q('[data-lw-in="sla"]') && /^Saved\./.test(says(g)) && g.d.activeElement === g.q('[data-lw="edit"]'), g.set.calls.length + ' calls, ' + says(g));
    const h = await out({});
    h.d.activeElement = null;
    await land(h);
    ok('control: the cursor nowhere in particular: drawn at once, Saved, cursor on Change', h.set.calls.length === 1 && /^Saved\./.test(says(h)) && h.d.activeElement === h.q('[data-lw="edit"]'), h.set.calls.length + ' calls');
  });

  await block('16. the minute tick draws the list again only when the overdue set changed', async () => {
    /** The Call Center open on Next steps, with setFilter and reload watched. W1 crosses the limit 9 minutes in. */
    const scene = async (o) => {
      const t = boot(Object.assign({ view: true }, o));
      await show(t);
      const set = K.spy(t.CC.setFilter), again = K.spy(t.CC.reload);
      t.CC.setFilter = set; t.CC.reload = again;
      return { t, set, again };
    };
    const a = await scene({});
    const n0 = a.t.draws();
    a.t.clock.tick(3 * MIN); a.t.settle();
    ok('three ticks with the same leads past the limit: the view is not drawn again', a.set.calls.length === 0 && a.t.draws() === n0, a.set.calls.length + ' calls, ' + (a.t.draws() - n0) + ' draws');
    ok('...while the chips on its rows keep counting', rowChip(a.t, 'L:W1').textContent === 'Waiting 9 min' && words(rowChip(a.t, 'L:L1')) === 'Waiting 45 min');
    a.t.clock.tick(6 * MIN); a.t.settle();
    ok('W1 passes the limit: exactly one setFilter("nextsteps")', a.set.calls.length === 1 && a.set.calls[0][0] === 'nextsteps' && a.t.draws() === n0 + 1, JSON.stringify(a.set.calls));
    ok('...and the list lifts it into the group', same(listOf(a.t), ['strip', 'heading', 'row L:L2', 'row L:L1', 'row L:W1', 'note', 'row L:A1', 'row L:IMP']) && text1(K.parseTags(a.t.html()).$('.lw-h')) === 'Uncontacted > 15 min (3)', JSON.stringify(listOf(a.t)));
    a.t.clock.tick(5 * MIN); a.t.settle();
    ok('the ticks after that: nothing more to regroup', a.set.calls.length === 1);
    a.t.leads[1].firstRespondedAt = a.t.clock.now();   // L1 was answered just now (changed in place)
    a.t.clock.tick(MIN); a.t.settle();
    ok('a lead leaves the set: one more regroup', a.set.calls.length === 2 && same(listOf(a.t).slice(0, 5), ['strip', 'heading', 'row L:L2', 'row L:W1', 'note']), JSON.stringify(listOf(a.t)));
    a.t.leads[2].firstRespondedAt = a.t.clock.now();   // L2 was answered, and this time the page says its data changed
    a.t.win('nbd:data-refreshed'); a.t.clock.tick(300); a.t.settle();
    ok('a data refresh that moves the set regroups too, without waiting for the minute', a.set.calls.length === 3 && same(listOf(a.t).slice(0, 4), ['strip', 'heading', 'row L:W1', 'note']), a.set.calls.length + ' calls, ' + JSON.stringify(listOf(a.t)));
    a.t.win('nbd:data-refreshed'); a.t.clock.tick(300); a.t.settle();
    ok('...and one that moves nothing draws nothing', a.set.calls.length === 3);
    ok('reload is never called', a.again.calls.length === 0);

    // every one of these holds the regroup back; once it is lifted the next tick regroups
    const blockers = [
      ['a call recording is playing', (t) => { const slot = t.d.createElement('div'); slot.setAttribute('data-cc-audio', 'c1'); const au = t.d.createElement('audio'); au.paused = false; au.ended = false; slot.appendChild(au); t.mount.appendChild(slot); t.au = au; }, (t) => { t.au.paused = true; }],
      ['the search box has focus', (t) => { t.q('#ccSearch').focus(); }, (t) => { t.q('#ccSearch').blur(); }],
      ['a textarea in the view has focus', (t) => { const x = t.d.createElement('textarea'); t.mount.appendChild(x); x.focus(); t.fx = x; }, (t) => { t.fx.blur(); }],
      ['a select in the view has focus', (t) => { const x = t.d.createElement('select'); t.mount.appendChild(x); x.focus(); t.fx = x; }, (t) => { t.fx.blur(); }],
      ['the tab is hidden', (t) => { t.d.hidden = true; }, (t) => { t.d.hidden = false; }],
      ['the Call Center is not the view on screen', (t) => { t.d.querySelector('#view-calls').className = 'view'; }, (t) => { t.d.querySelector('#view-calls').className = 'view active'; }],
      ['another tab of the Call Center is open', (t) => { t.CC._state.filter = 'all'; }, (t) => { t.CC._state.filter = 'nextsteps'; }],
      ['the snooze choices are open on a row', (t) => { t.CC._state.nextSnooze = 'L:L1'; }, (t) => { t.CC._state.nextSnooze = null; }],
      ['the date box is open on a row', (t) => { t.CC._state.nextSched = 'L:L1'; }, (t) => { t.CC._state.nextSched = null; }],
      ['a row is opened', (t) => { t.CC._state.nextOpen = 'L:L1'; }, (t) => { t.CC._state.nextOpen = null; }],
      ['the calls have not loaded', (t) => { t.CC._state.loaded = false; }, (t) => { t.CC._state.loaded = true; }],
      ['the reply clock editor is open', (t) => { t.click(t.q('[data-lw="edit"]')); }, (t) => { t.click(t.q('[data-lw="cancel"]')); }],
      ['the reply clock editor is open with focus on its Save button, not in a box (no field guards it then)', (t) => { t.click(t.q('[data-lw="edit"]')); t.q('#lwSave').focus(); }, (t) => { t.click(t.q('[data-lw="cancel"]')); }],
      ['something in the view asks not to be moved (data-hold-redraw, as an open draft does)', (t) => { const x = t.d.createElement('div'); x.setAttribute('data-hold-redraw', ''); t.mount.appendChild(x); t.fx = x; }, (t) => { t.mount.removeChild(t.fx); }],
    ];
    for (const [name, hold, lift] of blockers) {
      const s = await scene({});
      hold(s.t);
      s.set.calls.length = 0;
      const n = s.t.draws();
      s.t.clock.tick(10 * MIN);
      ok('held back while ' + name, s.set.calls.length === 0 && s.t.draws() === n, s.set.calls.length + ' calls');
      // Closing the editor draws the list itself (and that draw regroups it); every other lift leaves it to the next
      // tick. Either way the list is drawn exactly once, and comes out regrouped.
      s.set.calls.length = 0;
      lift(s.t);
      s.t.clock.tick(MIN); s.t.settle();
      ok('...and once it lifts the list is drawn again, once, regrouped', s.set.calls.length === 1 && listOf(s.t).indexOf('row L:W1') < listOf(s.t).indexOf('note') && s.again.calls.length === 0, s.set.calls.length + ' calls, ' + JSON.stringify(listOf(s.t)));
    }
    // hands on the list: a press, a touch, the pointer moving over it, the wheel or a key inside the Call Center holds the
    // redraw back for 2.5 seconds, so the rows never move between a rep's aim and the tap (W1 crosses the limit at the 9th tick)
    const hands = [['a pointer press', 'pointerdown'], ['the pointer moving over it', 'pointermove'], ['a mouse press', 'mousedown'], ['a touch', 'touchstart'], ['a finger moving', 'touchmove'], ['the wheel', 'wheel'], ['a key', 'keydown']];
    for (const [name, type] of hands) {
      const h = await scene({});
      h.t.clock.tick(8 * MIN + 59000);
      K.fire(h.t.dom, h.t.q('.cc-list'), type);
      h.t.clock.tick(1000);
      ok('held back while the rep\'s hands are on the list: ' + name + ' one second before the tick', h.set.calls.length === 0, h.set.calls.length + ' calls');
      h.t.clock.tick(MIN); h.t.settle();
      ok('...and the next tick, with nothing touched for a minute, draws it once, regrouped', h.set.calls.length === 1 && listOf(h.t).indexOf('row L:W1') < listOf(h.t).indexOf('note'), h.set.calls.length + ' calls');
    }
    const earlier = await scene({});
    earlier.t.clock.tick(8 * MIN + 55000);
    K.fire(earlier.t.dom, earlier.t.q('.cc-list'), 'pointerdown');
    earlier.t.clock.tick(5000);
    ok('a press five seconds before the tick is old enough: it draws at once', earlier.set.calls.length === 1, earlier.set.calls.length + ' calls');
    const outside = await scene({});
    outside.t.clock.tick(8 * MIN + 59000);
    K.fire(outside.t.dom, outside.t.d.querySelector('#board'), 'pointerdown');
    outside.t.clock.tick(1000);
    ok('a press outside the Call Center does not hold it back', outside.set.calls.length === 1, outside.set.calls.length + ' calls');
    // these do not hold it back
    const btn = await scene({});
    btn.t.q('[data-cc="ndone"]').focus();
    btn.t.clock.tick(10 * MIN);
    ok('a focused button does not hold it back', btn.set.calls.length === 1);
    const far = await scene({});
    const box = far.t.d.createElement('input'); far.t.d.querySelector('#view-crm').appendChild(box); box.focus();
    far.t.clock.tick(10 * MIN);
    ok('nor does a field with focus outside the Call Center', far.set.calls.length === 1);
    const paused = await scene({});
    const au = paused.t.d.createElement('audio'); au.paused = true; paused.t.mount.appendChild(au);
    paused.t.clock.tick(10 * MIN);
    ok('nor does a recording that is not playing', paused.set.calls.length === 1);
    const v = await scene({ claims: { role: 'viewer', companyId: 'C1' } });
    v.t.clock.tick(15 * MIN);
    ok('a viewer\'s view is never drawn again by the tick', v.set.calls.length === 0);
    const off = await scene({ flag: false });
    off.t.clock.tick(15 * MIN);
    ok('nor is it with the flag set to false', off.set.calls.length === 0);
    const solo = boot();
    solo.clock.tick(15 * MIN); solo.settle();
    ok('no Call Center loaded at all: the tick just repaints the chips', words(chipOn(solo, 'board', 'W1')) === 'Waiting 21 min');
  });

  await block('17. nothing is sent, and no lead is written', async () => {
    const t = boot({ view: true, leads: () => leadSet().concat([PAT()]), calls: [patCall()], lastRows: [] });
    const before = JSON.stringify(t.leads);
    await show(t);
    t.clock.tick(30 * MIN); t.settle();                        // chips, the count and two regroups
    t.click(t.q('[data-lw="edit"]')); t.type(t.q('[data-lw-in="sla"]'), '30'); t.click(t.q('[data-lw="cancel"]'));
    ['nbd:data-refreshed', 'nbd:attention-loaded', 'nbd:company-profile-loaded'].forEach((n) => t.win(n));
    t.clock.tick(MIN); t.settle(); await flush();
    const sp = t.sp;
    ok('fetch: 0 calls', sp.fetch.calls.length === 0);
    ok('navigator.sendBeacon: 0 calls', sp.beacon.calls.length === 0);
    ok('_httpsCallable: 0 calls', sp.callable.calls.length === 0);
    ok('updateDoc: 0 calls', sp.update.calls.length === 0);
    ok('setDoc: 0 calls', sp.set.calls.length === 0);
    ok('no text, email, review ask or template send', sp.sender.calls.length === 0, JSON.stringify(sp.sender.calls));
    ok('no toast, notification, app-icon badge or sound', sp.toast.calls.length + sp.notify.calls.length + sp.badge.calls.length + sp.audio.calls.length === 0);
    ok('no window.open, and no navigation (location.assign, replace, reload or an href)', sp.open.calls.length === 0 && sp.nav.calls.length === 0, JSON.stringify(sp.open.calls.concat(sp.nav.calls)));
    ok('nothing is copied to the clipboard', sp.clip.calls.length === 0);
    const mine = t.d.querySelectorAll('.lw-chip, .lw-nav, .lw-strip, .lw-clock, .lw-edit, .lw-field, .lw-h, .lw-status, .lw-label, .lw-btn, .lw-in');
    ok('control: the selector finds the feature\'s own elements', mine.length > 5, String(mine.length));
    ok('none of them is a link, carries an href or holds a link (no tel:, sms: or mailto: to tap)', mine.every((el) => String(el.tagName).toLowerCase() !== 'a' && !el.hasAttribute('href') && !el.querySelector('a')));
    ok('no settings save either (the editor was cancelled)', t.co.saves.length === 0);
    ok('the leads are exactly as they were loaded', JSON.stringify(t.leads) === before);
    // positive control: the same spies do fire when something really writes
    vm.runInContext('fetch("/x"); navigator.sendBeacon("/y");', t.ctx);
    ok('control: the fetch and sendBeacon spies fire when called from the page', sp.fetch.calls.length === 1 && sp.beacon.calls.length === 1);
    vm.runInContext('open("/x"); location.assign("/y"); location.href = "/z"; navigator.clipboard.writeText("c");', t.ctx);
    ok('control: the open, navigation and clipboard spies fire when called from the page', sp.open.calls.length === 1 && sp.nav.calls.length === 2 && sp.clip.calls.length === 1, JSON.stringify([sp.open.calls.length, sp.nav.calls.length, sp.clip.calls.length]));
    const done = t.q('[data-cc="ndone"]');
    t.click(done); await flush();
    ok('control: the view\'s own Done button writes the lead through updateDoc, and the spy sees it', sp.update.calls.length === 1 && /^leads\//.test(String(sp.update.calls[0][0])), JSON.stringify(sp.update.calls.map((c) => c[0])));
    // the source names none of the ways out (comments stripped)
    const uiSrc = K.stripJsComments(K.read(P.ui)), logicSrc = K.stripJsComments(K.read(P.logic));
    const WAYS_OUT = /\bfetch\s*\(|sendBeacon|httpsCallable|XMLHttpRequest|WebSocket|EventSource|executeSuggestion|sendSMS|sendEmail|pickAndRender|smsForLead|ReviewEngine|\b(?:updateDoc|setDoc|addDoc|deleteDoc|getDocs?|onSnapshot)\b|Notification|setAppBadge|showToast|new Audio|\bopen\s*\(|\blocation\b|\bhref\b|\b(?:mailto|tel|sms):|clipboard|\.click\s*\(|\.submit\s*\(/;
    ok('control: the scan catches window.open, location, an href, mailto:, tel:, sms:, the clipboard and a click', ['window.open("x")', 'location.assign("y")', 'a.href = "z"', '"mailto:a@b.c"', '"tel:+1"', '"sms:+1"', 'navigator.clipboard.writeText(t)', 'a.click()'].every((src) => WAYS_OUT.test(src)));
    ok('lead-wait.js names no network call, no Firestore call, no send, no notification, no window.open, no location, no link or clipboard', !WAYS_OUT.test(uiSrc), (uiSrc.match(WAYS_OUT) || [])[0]);
    ok('lead-wait-logic.js (the pure part) names none of them either', !WAYS_OUT.test(logicSrc), (logicSrc.match(WAYS_OUT) || [])[0]);
  });

  await block('18. the stylesheet', async () => {
    const cssText = K.read(P.css);
    const rules = K.cssRules(cssText);
    const rule = (sel, media) => K.cssRule(rules, sel, media ? { media: media } : undefined);
    const chip = rule('.lw-chip');
    ok('.lw-chip: one line, a label size no smaller than 11px', !!chip && chip['white-space'] === 'nowrap' && /\b1[1-9]px\b/.test(chip['font-size'] || ''), chip && chip['font-size']);
    ['waiting', 'late', 'paused', 'answered'].forEach((s) => {
      const r = rule('.lw-chip.lw-' + s);
      ok('.lw-' + s + ' takes its text and background from the theme', !!r && /var\(--/.test(r.color || '') && /var\(--/.test(r.background || ''), JSON.stringify(r));
    });
    ok('late is red and answered is green, by the theme\'s own variables', /--red\b/.test(rule('.lw-chip.lw-late').background) && /--green\b/.test(rule('.lw-chip.lw-answered').background));
    // A tint with nothing under it lets whatever the surface paints show through. A kanban card paints the palette's surface2, which on
    // the saturated novelty themes (avatar-fire, my-hero-academia, spongebob...) sank the late chip's text to 1.96:1; the sweep that
    // found it covered 82 themes of the 207 the theme engine can paint. Each chip mixes its tint into the theme's own surface
    // (var(--s)) instead, so it paints one solid colour of its own, whatever it sits on.
    ['.lw-chip', '.lw-chip.lw-waiting', '.lw-chip.lw-late', '.lw-chip.lw-paused', '.lw-chip.lw-answered'].forEach((sel) => {
      const r = rule(sel);
      ok(sel + ' mixes its tint into the theme\'s own surface (var(--s)), so a card\'s saturated colour cannot sink its text', !!r && /^color-mix\(in srgb,\s*var\(--[a-z]+\)\s+\d+%,\s*var\(--s\)\)$/.test(r.background || ''), r && r.background);
    });
    // The late chip's ring is a box-shadow, and forced colours (Windows high contrast) paints every chip alike and drops shadows: without
    // an outline there, a late chip on a card reads exactly like a waiting one (final review, 2026-12-11).
    const forcedLate = rule('.lw-chip.lw-late', '(forced-colors:active)');
    ok('in forced colours a late chip keeps its ring as an outline of its own text colour (box-shadow does not survive there)', !!forcedLate && /^\d+px solid currentColor$/.test(forcedLate.outline || '') && /^-?\d+px$/.test(forcedLate['outline-offset'] || ''), JSON.stringify(forcedLate));
    ok('...and it is the only rule in that mode: waiting, paused and answered are told apart by their words', rules.filter((r) => r.media && /forced-colors/.test(r.media)).length === 1 && rules.filter((r) => r.media && /forced-colors/.test(r.media))[0].selectors.join() === '.lw-chip.lw-late', JSON.stringify(rules.filter((r) => r.media && /forced-colors/.test(r.media)).map((r) => r.selectors)));
    // A late chip shows the same words as a waiting one; for a screen reader it also says "past the limit" in a span that is
    // out of sight but not out of the page (display:none and visibility:hidden would take it away from the reader too).
    const srRule = rule('.lw-sr');
    ok('.lw-sr is out of sight but not out of the page: out of the flow, 1px, clipped, never display:none or visibility:hidden', !!srRule && srRule.position === 'absolute' && srRule.width === '1px' && srRule.height === '1px' && srRule.overflow === 'hidden' && /^rect\(/.test(srRule.clip || '') && !('display' in srRule) && !('visibility' in srRule), JSON.stringify(srRule));
    ok('.lw-nav hides with the hidden attribute (its own display would beat the default rule)', !!rule('.lw-nav') && !!rule('.lw-nav[hidden]') && rule('.lw-nav[hidden]').display === 'none');
    // The collapsed rail hides every child of an entry but its icon, with !important; the repo's own counts come back there as
    // corner pills (kanban-force.css, visual audit 2026-07-19), because a count nobody can see there was a bug. So does this one.
    const railPill = rule('body.sidebar-collapsed .sidebar .ni > .lw-nav:not([hidden])', '*');
    ok('...and in the collapsed sidebar it is a corner pill like the other counts, not hidden', !!railPill && /^block\b/.test(railPill.display || '') && /!important/.test(railPill.display || '') && railPill.position === 'absolute' && !rule('body.sidebar-collapsed .sidebar .ni > .lw-nav', '*'), JSON.stringify(railPill));
    ok('...in the bottom corner, because the Call Center\'s own badge has the top one (top:auto, so the rule below for the open sidebar never stretches it)', !!railPill && /^\d+px$/.test(railPill.bottom || '') && /^\d+px$/.test(railPill.right || '') && (!railPill.top || railPill.top === 'auto'), JSON.stringify(railPill));
    // Final review, 2026-12-11: in the open sidebar the row (200px, the icon, "Call Center", the Call Center's red count) has no room
    // for a second ring beside that count: at the larger UI sizes it was cut off by the row, and at every size a ring that shrank
    // let two digits cross its own stroke. It never shrinks, and beside the red count it perches on the phone icon's corner.
    const navBase = rule('.lw-nav'), perch = rule('.nbadge:not(.dn) + .lw-nav');
    ok('.lw-nav never shrinks: a squeezed ring let its digits cross the stroke', !!navBase && navBase.flex === 'none', JSON.stringify(navBase));
    ok('...beside the Call Center\'s red count it is taken out of the row, at the top, with no auto margin pushing it to the right edge', !!perch && perch.position === 'absolute' && perch.top === '0' && /^0 0 0 \d+px$/.test(perch.margin || '') && !/auto/.test(perch.margin || '') && !('margin-left' in perch), JSON.stringify(perch));
    ok('...a count that is small enough for the corner: 10px type, no side padding past 4px', !!perch && /^10px$/.test(perch['font-size'] || '') && /^0 4px$/.test(perch.padding || ''), JSON.stringify(perch));
    ok('...and nothing else in the sheet places it in the row beside that count', rules.filter((r) => r.selectors.some((sel) => /\.nbadge/.test(sel))).length === 1, JSON.stringify(rules.filter((r) => r.selectors.some((sel) => /\.nbadge/.test(sel))).map((r) => r.selectors)));
    ok('...and a count of 0 (hidden) never shows there as an empty pill: every rule for the collapsed rail leaves out [hidden]', rules.filter((r) => r.selectors.some((sel) => /sidebar-collapsed/.test(sel))).length > 0 && rules.every((r) => r.selectors.every((sel) => !/sidebar-collapsed/.test(sel) || /:not\(\[hidden\]\)/.test(sel))), JSON.stringify(rules.filter((r) => r.selectors.some((sel) => /sidebar-collapsed/.test(sel))).map((r) => r.selectors)));
    const chipInRow = rule('.cc-row-top .lw-chip'), dueBesideChip = rule('.cc-row-top .lw-chip + .cc-next-due');
    ok('in a Call Center row the chip stays beside the name, and the due line keeps its width (a long name is what shortens)', !!chipInRow && chipInRow['margin-right'] === 'auto' && !!dueBesideChip && dueBesideChip.flex === 'none' && chip.flex === 'none', JSON.stringify([chipInRow, dueBesideChip]));
    // On a 360px phone the chip (74-113px) used to take that room from the name: "Jennifer Tho…", "Maria Gonzal…". A row that
    // carries a chip may now wrap instead, so the chip or the due line drops to a second line and the name stays whole.
    const wrapRow = rule('.cc-row-top:has(> .lw-chip)');
    ok('a row that carries a chip wraps rather than cutting the name short', !!wrapRow && wrapRow['flex-wrap'] === 'wrap', JSON.stringify(wrapRow));
    ok('...and when the due line drops to a line of its own it stays at the right edge', !!dueBesideChip && dueBesideChip['margin-left'] === 'auto', JSON.stringify(dueBesideChip));
    ok('...only for rows with a chip: no rule wraps the Call Center\'s other rows', rules.every((r) => !('flex-wrap' in r.decls) || r.selectors.every((sel) => /lw-/.test(sel))), JSON.stringify(rules.filter((r) => 'flex-wrap' in r.decls).map((r) => r.selectors)));
    ok('the editor\'s buttons and boxes are 44px tall', ['.lw-btn', '.lw-in'].every((sel) => { const r = rule(sel); return !!r && r['min-height'] === '44px'; }));
    const values = rules.reduce((out, r) => out.concat(Object.keys(r.decls).map((k) => [k, r.decls[k], r.selectors.join(',')])), []);
    ok('no hex colour: every colour is a theme variable', values.every((v) => !/#[0-9a-fA-F]{3,8}\b/.test(v[1])), JSON.stringify(values.filter((v) => /#[0-9a-fA-F]{3,8}\b/.test(v[1]))));
    ok('no transition or animation of its own', values.every((v) => !/^(transition|animation)/.test(v[0])));
    const forced = values.filter((v) => /!important/.test(v[1]));
    ok('nothing is forced with !important, but the collapsed rail\'s count (that rail hides every entry\'s children with !important; its own counts beat it the same way)', forced.length === 1 && forced[0][0] === 'display' && /sidebar-collapsed/.test(forced[0][2]), JSON.stringify(forced));
    ok('every rule is one of this feature\'s (.lw-*), or places its chip inside a card', rules.every((r) => r.selectors.every((sel) => /\.lw-/.test(sel))), JSON.stringify(rules.filter((r) => !r.selectors.every((sel) => /\.lw-/.test(sel))).map((r) => r.selectors)));
  });

  await block('18b. the paused chip\'s words are readable (4.5:1) on every theme and surface the chip can sit on', async () => {
    const cssRules = K.cssRules(K.read(P.css));
    const themeCss = K.read('docs/pro/css/theme-system.css');
    const hex = (h) => { h = h.replace('#', ''); if (h.length === 3) h = h.split('').map((x) => x + x).join(''); return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)); };
    const themes = {};
    for (const t of themeCss.matchAll(/:root\[data-theme="([^"]+)"\]\s*\{([^}]*)\}/g)) {
      const v = themes[t[1]] || (themes[t[1]] = {});
      for (const d of t[2].matchAll(/(--[a-z0-9]+):\s*([^;]+);/g)) v[d[1]] = d[2].trim();
    }
    // a colour as {c:[r,g,b], a}; var() with its fallback, color-mix(in srgb) with transparent, hex and rgb()/rgba()
    const splitTop = (s) => { const out = []; let depth = 0, cur = ''; for (const ch of s) { if (ch === '(') depth++; if (ch === ')') depth--; if (ch === ',' && depth === 0) { out.push(cur); cur = ''; } else cur += ch; } out.push(cur); return out.map((x) => x.trim()); };
    function val(expr, tok, depth) {
      if (depth > 8) return null;
      expr = String(expr).trim();
      let m;
      if ((m = /^var\(\s*(--[\w-]+)\s*(?:,([\s\S]+))?\)$/.exec(expr))) return tok[m[1]] !== undefined ? val(tok[m[1]], tok, depth + 1) : (m[2] ? val(m[2], tok, depth + 1) : null);
      if (expr === 'transparent') return { c: [0, 0, 0], a: 0 };
      if ((m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(expr))) return { c: hex(m[1]), a: 1 };
      if ((m = /^rgba?\(([^)]+)\)$/.exec(expr))) { const p = m[1].split(',').map(parseFloat); return { c: p.slice(0, 3), a: p.length > 3 ? p[3] : 1 }; }
      if ((m = /^color-mix\(\s*in srgb\s*,([\s\S]+)\)$/.exec(expr))) {
        const parts = splitTop(m[1]).map((x) => { const q = /^([\s\S]+?)(?:\s+(\d+(?:\.\d+)?)%)?$/.exec(x); return { v: val(q[1], tok, depth + 1), p: q[2] === undefined ? null : parseFloat(q[2]) / 100 }; });
        if (parts.length !== 2 || !parts[0].v || !parts[1].v) return null;
        let p0 = parts[0].p, p1 = parts[1].p;
        if (p0 === null && p1 === null) { p0 = 0.5; p1 = 0.5; } else if (p0 === null) p0 = 1 - p1; else if (p1 === null) p1 = 1 - p0;
        const a = parts[0].v.a * p0 + parts[1].v.a * p1;
        if (a === 0) return { c: [0, 0, 0], a: 0 };
        const c = [0, 1, 2].map((i) => (parts[0].v.c[i] * parts[0].v.a * p0 + parts[1].v.c[i] * parts[1].v.a * p1) / a);
        return { c, a };
      }
      return null;
    }
    const lum = (c) => { const n = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * n(c[0]) + 0.7152 * n(c[1]) + 0.0722 * n(c[2]); };
    const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
    const over = (top, under) => [0, 1, 2].map((i) => top.c[i] * top.a + under[i] * (1 - top.a));
    const ruleOf = (sel) => { const r = cssRules.filter((x) => x.selectors.indexOf(sel) !== -1)[0]; return r ? r.decls : null; };
    const names = Object.keys(themes);
    ok('control: the theme sheet parses (many themes, the default and the light one among them)', names.length >= 60 && !!themes['nbd-original'] && !!themes.paper, String(names.length));
    ['.lw-chip', '.lw-chip.lw-paused'].forEach((sel) => {
      const d = ruleOf(sel);
      let worst = null, bad = [];
      names.forEach((n) => {
        const tok = Object.assign({}, themes[n]);
        ['--bg', '--s', '--s2', '--s3', '--paper'].forEach((sk) => {
          if (tok[sk] === undefined) return;
          const under = val(tok[sk], tok, 0), text = val(d.color, tok, 0), back = val(d.background, tok, 0);
          if (!under || !text || !back || under.a !== 1) { bad.push(n + ' ' + sk + ' unreadable colour'); return; }
          const r = ratio(text.c, over(back, under.c));
          if (!worst || r < worst.r) worst = { r, n, sk };
          if (r < 4.5) bad.push(n + ' ' + sk + ' ' + r.toFixed(2));
        });
      });
      ok(sel + ': the words clear 4.5:1 on every theme and surface (11px bold is small text)', !!d && !!worst && bad.length === 0, bad.slice(0, 6).join('; ') + (bad.length > 6 ? ' ... ' + bad.length + ' in all' : ''));
      ok(sel + ': ...and it stays the quiet chip: no bolder a colour than the page text itself', !!d && !/^var\(--t\)$/.test(String(d.color).trim()), d && d.color);
    });
  });

  await block('19. what a screen reader hears: a late chip says so, and a Next steps row is described by its chip', async () => {
    const t = boot();
    const late = chipOn(t, 'board', 'L1'), wait = chipOn(t, 'board', 'W1'), ans = chipOn(t, 'board', 'A1');
    const hiddenIn = (c) => (c ? c.querySelectorAll('.lw-sr') : []);
    ok('control: a late, a waiting and an answered chip on the board', !!late && !!wait && !!ans && late.className === 'lw-chip lw-late' && wait.className === 'lw-chip lw-waiting' && ans.className === 'lw-chip lw-answered');
    ok('a late chip reads "Waiting 42 min, past the limit": the words on show, then the same chip\'s hidden words', late.textContent === 'Waiting 42 min, past the limit' && words(late) === 'Waiting 42 min' && hiddenIn(late).length === 1 && hiddenIn(late)[0].textContent === ', past the limit', late.textContent);
    ok('a waiting or an answered chip reads exactly what it shows: nothing is hidden in it', [wait, ans].every((c) => c.textContent === words(c) && hiddenIn(c).length === 0));
    ok('the hidden words are plain text a reader reaches: no aria-hidden, no role', !hiddenIn(late)[0].hasAttribute('aria-hidden') && !hiddenIn(late)[0].hasAttribute('role'));
    ok('no chip has an aria-label or a role (a bare span cannot be named); the title stays as its description', allChips(t).every((c) => !c.hasAttribute('aria-label') && !c.hasAttribute('role') && (c.getAttribute('title') || '').length > 0));
    ok('...on every surface: the list row and the phone card say it too', ['list', 'cards'].every((where) => chipOn(t, where, 'L1').textContent === 'Waiting 42 min, past the limit' && hiddenIn(chipOn(t, where, 'W1')).length === 0));
    ok('a chip outside Next steps describes nothing and has no id', allChips(t).every((c) => !c.hasAttribute('id')));

    // W1 turns late as the clock runs: the same element gets the hidden words, and a second paint writes nothing
    t.clock.tick(9 * MIN); t.settle();
    ok('a chip that turns late at the limit gets the hidden words on the same element', chipOn(t, 'board', 'W1') === wait && wait.className === 'lw-chip lw-late' && wait.textContent === 'Waiting 15 min, past the limit' && hiddenIn(wait).length === 1, wait.textContent);
    t.quiet(); t.UI.refresh();
    ok('painting it again writes nothing', t.log.length === 0, t.log.join(', '));
    t.clock.tick(MIN); t.settle();
    ok('a minute later the words on show move and the hidden words stay: one hidden span, never two', wait.textContent === 'Waiting 16 min, past the limit' && hiddenIn(wait).length === 1, wait.textContent);
    // L1 is reached: it stops being late, and the hidden words go with it
    t.leads[1].firstRespondedAt = NOW - 38 * MIN;
    t.clock.tick(3000); t.UI.refresh(); t.settle();
    ok('a late chip that turns answered loses its hidden words, on the same element', chipOn(t, 'board', 'L1') === late && late.className === 'lw-chip lw-answered' && late.textContent === 'Answered in 4 min' && hiddenIn(late).length === 0, late.className + ' | ' + late.textContent);

    // Next steps rows (the real view): the row's button is named "Open <name>", and a button's label replaces what is inside it
    const v = boot({ view: true, leads: () => leadSet().concat([PAT()]), calls: [patCall()] });
    await show(v);
    const btnOf = (id) => { const r = rowEl(v, id); return r ? r.querySelector('.cc-row-main') : null; };
    const byId = (id) => v.d.querySelectorAll('[data-lw-chip]').filter((c) => c.getAttribute('id') === id);
    const rows = ['L:L2', 'c_cb', 'L:L1', 'L:W1', 'L:A1'];
    const chips = rows.map((id) => rowChip(v, id)), btns = rows.map(btnOf);
    ok('control: five rows, each with a chip and a button', chips.every(Boolean) && btns.every(Boolean), JSON.stringify(rows.map((id, i) => [id, !!chips[i], !!btns[i]])));
    ok('each row\'s button is described by its chip: aria-describedby is the id of that chip', rows.every((id, i) => !!chips[i].getAttribute('id') && btns[i].getAttribute('aria-describedby') === chips[i].getAttribute('id')), JSON.stringify(btns.map((b) => b.getAttribute('aria-describedby'))));
    ok('...and every id is the one chip\'s: no two chips share one', new Set(chips.map((c) => c.getAttribute('id'))).size === chips.length && chips.every((c) => byId(c.getAttribute('id')).length === 1), JSON.stringify(chips.map((c) => c.getAttribute('id'))));
    ok('what a reader gets from the description is the chip\'s whole text: the wait, and "past the limit" for a late one', chips[0].textContent === 'Waiting 3 h, past the limit' && chips[2].textContent === 'Waiting 42 min, past the limit' && chips[3].textContent === 'Waiting 6 min' && chips[4].textContent === 'Answered in 4 min', JSON.stringify(chips.map((c) => c.textContent)));
    ok('the button\'s own label is the view\'s, word for word', btns[0].getAttribute('aria-label') === 'Open Lou Later' && btns[2].getAttribute('aria-label') === 'Open Lee Late' && btns[3].getAttribute('aria-label') === 'Open Wes Waiting', JSON.stringify(btns.map((b) => b.getAttribute('aria-label'))));
    ok('a row with no chip has no description (the imported lead)', !!btnOf('L:IMP') && btnOf('L:IMP').getAttribute('aria-describedby') === null);
    ok('the chip is still inside the button, beside the name, and takes no clicks', chips.every((c, i) => btns[i].contains(c) && c.parentNode.className === 'cc-row-top' && Object.keys(c.listeners).length === 0));
    v.quiet();
    ok('painting again writes nothing (ids and descriptions are written once)', v.settle() === 0 && v.log.length === 0, v.log.join(', '));
    v.clock.tick(5 * MIN); v.settle();
    ok('the chip counts on and keeps its id; the button keeps pointing at it', rowChip(v, 'L:L2') === chips[0] && words(chips[0]) === 'Waiting 3 h' && btns[0].getAttribute('aria-describedby') === chips[0].getAttribute('id') && words(chips[3]) === 'Waiting 11 min');
    // someone else's description on the same button stays
    btns[3].setAttribute('aria-describedby', 'x-help ' + chips[3].getAttribute('id'));
    v.quiet(); v.UI.refresh();
    ok('a description someone else put on the button stays; the chip\'s id is not added twice', btns[3].getAttribute('aria-describedby') === 'x-help ' + chips[3].getAttribute('id') && v.log.length === 0, btns[3].getAttribute('aria-describedby') + ' | ' + v.log.join(', '));
    btns[3].setAttribute('aria-describedby', 'x-help');
    v.UI.refresh(); v.settle();
    ok('...and the chip is put back after it, once', btns[3].getAttribute('aria-describedby') === 'x-help ' + chips[3].getAttribute('id'), btns[3].getAttribute('aria-describedby'));
    // A chip goes when the page can no longer say honestly how long the wait was (a lead reached at a time nothing pins).
    // Neither W1 nor A1 is past the limit, so the list is not drawn again and the very same buttons are still there.
    v.leads.filter((l) => l.id === 'W1')[0].lastContactedAt = NOW - 5 * MIN;
    v.leads.filter((l) => l.id === 'A1')[0].firstRespondedAt = null;
    v.leads.filter((l) => l.id === 'A1')[0].lastContactedAt = NOW - 100 * MIN;
    v.clock.tick(3000); v.UI.refresh(); v.settle();
    ok('control: both chips are gone and the rows and their buttons are the same elements', rowChip(v, 'L:W1') === null && rowChip(v, 'L:A1') === null && btnOf('L:W1') === btns[3] && btnOf('L:A1') === btns[4]);
    ok('a chip that goes takes its own id off its button: someone else\'s description stays', btns[3].getAttribute('aria-describedby') === 'x-help', btns[3].getAttribute('aria-describedby'));
    ok('...and a button with nothing else on it ends with no aria-describedby at all', btns[4].getAttribute('aria-describedby') === null && !btns[4].hasAttribute('aria-describedby'));
    ok('...the rows still carrying a chip are untouched', btns[0].getAttribute('aria-describedby') === chips[0].getAttribute('id') && btns[1].getAttribute('aria-describedby') === chips[1].getAttribute('id') && btns[2].getAttribute('aria-describedby') === chips[2].getAttribute('id'), JSON.stringify(btns.map((b) => b.getAttribute('aria-describedby'))));
  });

  await flush();
  ok('no promise was left to reject on its own', stray.length === 0, stray.map((e) => (e && e.stack) || e).join('\n'));
  S.done();
})().catch((e) => { console.log('the suite itself stopped: ' + ((e && e.stack) || e)); process.exitCode = 1; });

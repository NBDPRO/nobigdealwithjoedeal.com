/**
 * tests/reengage-queue-2026-12-10.test.js - the Call Center's "Re-engage" section on the Next steps tab
 * (docs/pro/js/reengage-queue.js, reading docs/pro/js/reengage-logic.js, hooked into docs/pro/js/call-center-view.js).
 *
 * The REAL view, rules and screen run in a vm on the shared fake DOM, on a clock held at noon New York,
 * 2026-12-10. Every tap is a real click event through the view's and the section's own listeners.
 *
 *   1. wiring      the three files are fetched on the first Next steps render and never at boot; with the module
 *                  absent, slow, broken or switched off the screen is byte for byte what it was
 *   2. the list    heading, count, days quiet, stage / town / phone, source, last touch; who is left out
 *  2b. the screen around the section: the view's own "nothing here" sentence above queue rows, and what the live
 *                  region announces
 *   3. row actions Done / Not this / Snooze / Undo write through the view's own handlers, with the right hold
 *   4. Lost        moveCard(id, 'lost') once; the list is redrawn only when the move was committed
 *   5. drafts      the three editable drafts, the consent gates, and the hand-off to the rep's own phone or mail
 *  5b. Open in Mail asks the company's unsubscribe register first; an answer it cannot get is not a "no"
 *  5c. the message box: the cursor goes into it when a draft is opened from the keyboard, and keeps its place when the view
 *                  redraws the screen under it
 *   6. the real phone hand-off: the server is asked before Messages opens; a "no" opens nothing
 *   7. names       the company and rep in a draft come from this tenant, through the real brand resolver
 *   8. the setting who may change the number of days, what is accepted, and that a save cannot land on another company
 *  8b. a save still out when the account changes (nothing is said on the next account's screen) or when the rep has
 *                  gone on to type in another box (their cursor and the list are left alone); the hold markers
 *   9. two tenants, an account change, and the zone
 *  10. nothing is sent or written by looking, opening or typing
 *  11. every value from a lead, a tenant or a server reply is escaped
 *  12. the stylesheet
 *
 * Run: node tests/reengage-queue-2026-12-10.test.js
 */
'use strict';

const vm = require('vm');
const nodeCrypto = require('crypto');
const K = require('./lib/src-kit');
const R = require('../docs/pro/js/reengage-logic.js');
const J = require('../docs/pro/js/ky-insurance-law.js');

const S = K.suite('re-engage queue: the screen');
const NOW = Date.parse('2026-12-10T17:00:00Z');   // noon in New York
const DAY = 86400000;
const ago = (d) => NOW - d * DAY;
const JS = 'docs/pro/js/';
const SHEET = 'docs/pro/css/reengage.css';
const ASKED = ['/pro/css/reengage.css?v=1', '/pro/js/reengage-logic.js?v=1', '/pro/js/reengage-queue.js?v=1'];
const HOOK = 'body += reengageSection(';
const EASTERN = 'America/New_York';
const SENT = 'Sent from your phone. Tap ✓ Done to clear them from this list.';
const BAD_DAYS = 'Enter a whole number of days from 7 to 365.';
const EMPTY = 'No one to re-engage right now. Leads with a next step, a snooze or a follow-up date still ahead are not listed here.';
const NO_MATCH = 'No one in this list matches your search.';

function same(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  const ka = Object.keys(a).sort(), kb = Object.keys(b).sort();
  return ka.length === kb.length && ka.every((k, i) => k === kb[i] && same(a[k], b[k]));
}
const show = (v) => { try { return JSON.stringify(v); } catch (_) { return String(v); } };

// The view's text without its one re-engage statement: what the screen was before this feature. Rendering it
// beside the real file proves the statement changes nothing while the module is absent or switched off.
function withoutHook(text) {
  const lines = text.split('\n');
  const at = lines.map((l, i) => (l.indexOf(HOOK) !== -1 ? i : -1)).filter((i) => i !== -1);
  if (at.length !== 1) throw new Error('expected the re-engage statement on exactly one line of call-center-view.js, found ' + at.length);
  lines.splice(at[0], 1);
  return lines.join('\n');
}

// One tenant's loaded leads. By the rules: STEP has a Next step (an estimate out 30 days), WON is closed, FRESH was
// reached 5 days ago, DNC is marked Do Not Contact, OTHERS belongs to a teammate. The other five are quiet.
function fixture(uid) {
  const mine = (o) => Object.assign({ userId: uid, createdAt: ago(200) }, o);
  return [
    mine({ id: 'STEP', firstName: 'Sam', lastName: 'Step', stage: 'estimate_sent_cash', phone: '(859) 555-0120', stageStartedAt: ago(30) }),
    mine({ id: 'DANA', firstName: 'Dana', lastName: 'Smith', stage: 'inspected', city: 'Florence', phone: '(859) 555-0111', email: 'dana@example.test',
      tcpaConsent: true, tcpaConsentAt: ago(90), confirmedSource: 'google', lastContactedAt: ago(23), lastContactType: 'call' }),
    mine({ id: 'XSS', firstName: '<img src=x onerror=alert(1)>', lastName: '"O\'Neil" & <b>Co</b>', stage: '<i>odd</i>', city: '<u>Town</u>', source: '<script>alert(2)</script>',
      phone: '8595550133', email: 'x@example.test', tcpaConsent: true, tcpaConsentAt: ago(90), lastRepMessageAt: ago(25) }),
    mine({ id: 'ED', firstName: 'Ed', lastName: 'Mail', stage: 'contacted', address: '9 Elm St, Covington, KY', email: 'ed@example.test', source: 'Yard sign', lastInboundAt: ago(30) }),
    mine({ id: 'TEX', firstName: 'Tess', lastName: 'Text', stage: 'inspected', phone: '(859) 555-0144', lastContactedAt: ago(35), lastContactType: 'sms' }),
    mine({ id: 'NOPE', firstName: 'Nia', lastName: 'Nope', stage: 'new', createdAt: ago(45) }),
    mine({ id: 'WON', firstName: 'Will', lastName: 'Won', stage: 'closed', reviewRequested: true, stageStartedAt: ago(40), lastContactedAt: ago(40) }),
    mine({ id: 'FRESH', firstName: 'Fay', lastName: 'Fresh', stage: 'inspected', lastContactedAt: ago(5) }),
    mine({ id: 'DNC', firstName: 'Don', lastName: 'Nocall', stage: 'inspected', phone: '(859) 555-0155', doNotContact: true, lastContactedAt: ago(40) }),
    { id: 'OTHERS', userId: 'OTHER', companyId: 'co1', firstName: 'Olga', lastName: 'Others', stage: 'inspected', lastContactedAt: ago(50), createdAt: ago(200) },
  ];
}
const QUIET = ['DANA', 'XSS', 'ED', 'TEX', 'NOPE'];   // freshest first
const STAGES = { 'new': ['New', 'new'], contacted: ['Contacted', 'active'], inspected: ['Inspected', 'active'], estimate_sent_cash: ['Estimate sent', 'active'], closed: ['Closed', 'won'], lost: ['Lost', 'lost'] };

/**
 * Boot the Call Center on the fake DOM. opts: uid, claims (null = not loaded yet), leads, calls (phone_calls rows),
 * profile (this tenant's companyProfile), tenant (whose saved profile is loaded; null = none yet), flags, brand,
 * platform, lazy ('none' no loader and no module | 'never' | 'pending' | 'real'), lost (part of a file name whose
 * first fetch fails), hook (false = the view without its re-engage statement), realShare (the real phone-share.js),
 * realProfile (the real company-profile.js).
 */
function boot(opts) {
  const o = opts || {};
  class FakeDate extends Date {
    constructor(...a) { if (a.length) super(...a); else super(NOW); }
    static now() { return NOW; }
  }
  const uid = o.uid || 'U';
  const leads = o.leads || fixture(uid);
  // What the stubs answer. A test may change these between taps.
  const st = {
    tenant: 'tenant' in o ? o.tenant : uid, resolve: undefined, save: 'ok', share: { shared: true, via: 'sms' }, move: true,
    confirm: true, check: { ok: true }, lazy: o.lazy || '', lost: o.lost || '', hold: null, updateFails: false, clipFails: false,
    registry: [], regFails: false, regHold: null,   // the unsubscribe register: the documents on it, a read that fails, a read that stays out
  };
  const events = [], tripped = [], bus = {};
  const trip = (name) => () => { tripped.push(name); };

  const dom = K.makeDom();
  const page = dom.document.createElement('div'); page.setAttribute('id', 'view-calls');
  const screen = dom.document.createElement('div'); screen.setAttribute('class', 'view-scroll');
  page.appendChild(screen); dom.document.body.appendChild(page);
  // The view puts the caret back at the end of the Search box after it draws (the fake box has no selection of its own:
  // this keeps what was set, so a test can see where the cursor was put and how many times).
  const ELEMENT = Object.getPrototypeOf(screen);
  if (typeof ELEMENT.setSelectionRange !== 'function') ELEMENT.setSelectionRange = function (from, to) { this.selectionStart = from; this.selectionEnd = to; this.selectionSets = (this.selectionSets || 0) + 1; };
  let raw = '', paints = 0;
  const inner = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(screen), 'innerHTML');
  Object.defineProperty(screen, 'innerHTML', { configurable: true, get() { return raw; }, set(v) {
    raw = String(v); paints++; inner.set.call(this, v);
    // a drawn Search box starts with the value its markup carries, as a real one does (the view reads its length to put the caret back)
    const box = this.querySelector('#ccSearch');
    if (box && typeof box.value !== 'string') box.value = box.getAttribute('value') || '';
    // a drawn message box has its cursor at the start of the words, as a real one does until something moves it
    this.querySelectorAll('textarea').forEach((x) => { x.selectionStart = 0; x.selectionEnd = 0; });
  } });

  const rowsDb = { phone_text_days: [], phone_calls: o.calls || [] };
  const spies = {
    fetch: K.spy(async () => ({ ok: true })),
    beacon: K.spy(() => true),
    callable: K.spy((_f, name) => async (data) => { events.push(['callable', name, data]); return { data: data && data.action === 'check' ? st.check : { ok: true } }; }),
    updateDoc: K.spy(async (ref, patch) => { events.push(['update', ref, patch]); if (st.hold) await st.hold; if (st.updateFails) throw new Error('offline'); }),
    setDoc: K.spy(async () => {}),
    toast: K.spy(),
    resolve: K.spy(async () => (st.resolve === undefined ? st.tenant : st.resolve)),
    save: K.spy(async (patch) => {
      if (st.hold) await st.hold;
      if (st.save === 'denied') throw Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' });
      if (st.save === 'down') throw new Error('network down');
      if (st.save === 'ok') win._companyProfile = Object.assign({}, win._companyProfile, patch);
      return win._companyProfile;   // 'silent': returns without having saved anything
    }),
    share: K.spy(async (a) => { events.push(['share', a]); if (st.hold) await st.hold; if (st.share === 'throw') throw new Error('share blew up'); return st.share; }),
    move: K.spy(async (id, stage) => {
      if (st.hold) await st.hold;
      if (st.move === 'throw') throw new Error('move blew up');
      if (st.move === true) leads.forEach((l) => { if (l.id === id) l.stage = stage; });
      return st.move;
    }),
    clip: K.spy(async () => { if (st.clipFails) throw new Error('not allowed'); }),
    getDoc: K.spy(async (ref) => { events.push(['lookup', ref]); if (st.regHold) await st.regHold; if (st.regFails) throw new Error('offline'); return { exists: () => st.registry.indexOf(ref) !== -1 }; }),
    assign: K.spy((href) => { events.push(['open', href]); }),
    confirm: K.spy(async (q) => { events.push(['ask', q]); return st.confirm; }),
    load: K.spy((src) => {
      if (st.lazy === 'pending') return new Promise(() => {});
      if (st.lost && src.indexOf(st.lost) !== -1) { st.lost = ''; return Promise.resolve(); }   // one fetch fails: the loader still resolves
      if (st.lazy === 'real' && /\.js(\?|$)/.test(src)) run(src.replace(/^\/pro\/js\//, '').replace(/\?.*$/, ''));
      return Promise.resolve();
    }),
  };
  const win = {
    document: dom.document,
    addEventListener: (type, f) => { (bus[type] = bus[type] || []).push(f); },
    NBDFlags: { get: (n) => (o.flags && n in o.flags ? o.flags[n] : undefined) },
    _userClaims: 'claims' in o ? o.claims : {}, _user: { uid, displayName: 'Riley Tester' }, _userSettings: {}, _leads: leads,
    collection: (d, n) => n, where: () => null, orderBy: () => null, limit: () => null, query: (c) => c,
    getDocs: async (c) => ({ docs: (rowsDb[c] || []).map((r) => ({ id: r.id, data: () => Object.assign({}, r) })) }),
    location: { search: '', pathname: '/pro/dashboard.html', hash: '#/calls', assign: spies.assign },
    _functions: {}, _httpsCallable: spies.callable,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    // SHA-256 as the page asks for it, answered in the same turn: the real one runs on a thread and would make these taps race the settle()
    getDoc: spies.getDoc, TextEncoder,
    crypto: { subtle: { digest: async (_alg, data) => { const h = nodeCrypto.createHash('sha256').update(Buffer.from(data.buffer, data.byteOffset, data.byteLength)).digest(); return h.buffer.slice(h.byteOffset, h.byteOffset + h.byteLength); } } },
    showToast: spies.toast, doc: (_db, col, id) => col + '/' + id, updateDoc: spies.updateDoc, setDoc: spies.setDoc, serverTimestamp: () => 'SERVER_TS',
    STAGE_META: Object.keys(STAGES).reduce((m, k) => { m[k] = { label: STAGES[k][0] }; return m; }, {}),
    stageRole: (k) => (STAGES[k] ? STAGES[k][1] : ''),
    NBDJurisdiction: { resolveTimeZone: J.resolveTimeZone },
    moveCard: spies.move, nbdConfirm: spies.confirm, fetch: spies.fetch,
    navigator: { clipboard: { writeText: spies.clip }, sendBeacon: spies.beacon },
    // Every way this CRM can send or push on its own. None may ever be reached from the section.
    SmartFollowup: { executeSuggestion: trip('SmartFollowup.executeSuggestion') },
    NBDComms: { sendSMS: trip('NBDComms.sendSMS'), sendEmail: trip('NBDComms.sendEmail') },
    ReviewEngine: { sendReviewSMS: trip('ReviewEngine.sendReviewSMS'), sendReviewEmail: trip('ReviewEngine.sendReviewEmail') },
    TemplatesLibrary: { pickAndRender: trip('TemplatesLibrary.pickAndRender') },
    PortalLinkHelpers: { smsForLead: trip('PortalLinkHelpers.smsForLead') },
    NBDWinback: { send: trip('NBDWinback.send') },
  };
  if (st.lazy !== 'none') win.ScriptLoader = { load: spies.load };
  if (!o.realShare) win.NBDPhoneShare = { share: spies.share, mailtoHref: (email, subject, body) => 'mailto:' + email + '?subject=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(body) };
  if (!o.realProfile) {
    win._companyProfile = o.profile || {};
    win._companyProfileLoaded = st.tenant != null;
    win._companyProfileLoadedKey = () => (win._companyProfileLoaded === true ? st.tenant : null);
    win._resolveCompanyKey = spies.resolve;
    win._saveCompanyProfile = spies.save;
    win._brand = () => ('brand' in o ? o.brand : { displayName: 'Acme Roofing', legalName: 'Acme Roofing LLC' });
    win._isNbdPlatformTenant = () => !!o.platform;
    win.NBD_COMPANY_PROFILE_DEFAULTS = { brand: { displayName: 'Platform Co', legalName: 'Platform Co Home Solutions' } };
  }

  const sandbox = { window: win, document: dom.document, console, setTimeout, clearTimeout, Promise, URLSearchParams, Date: FakeDate, Object, Array, String, Number, JSON, Math, RegExp,
    isFinite, CSS: { escape: (s) => String(s) }, history: { replaceState() {} }, navigator: win.navigator, fetch: spies.fetch, localStorage: win.localStorage };
  win.history = sandbox.history;
  vm.createContext(sandbox);
  const run = (f, change) => vm.runInContext(change ? change(K.read(JS + f)) : K.read(JS + f), sandbox, { filename: f });
  if (o.realProfile) {
    // The real brand resolver. With no db yet, its save fills this tenant's profile in memory and writes nowhere.
    if (o.platform) win.__NBD_OWNER_UID = uid;
    run('company-profile.js');
    if (o.brand) win._saveCompanyProfile({ brand: o.brand });
  }
  win.db = {};
  if (o.realShare) run('phone-share.js');
  ['call-center-filters-logic.js', 'call-center-loop-logic.js', 'next-step-logic.js', 'next-step-actions.js'].forEach((f) => run(f));
  if (!st.lazy) { run('reengage-logic.js'); run('reengage-queue.js'); }
  run('call-center-view.js', o.hook === false ? withoutHook : null);

  const CC = win.NBDCallCenter;
  const flush = () => new Promise((r) => setTimeout(r, 0));
  const settle = async () => { await flush(); await flush(); };
  const all = (sel) => screen.querySelectorAll(sel);
  const find = (sel) => screen.querySelector(sel);
  const row = (id) => all('[data-rq-row]').filter((r) => r.getAttribute('data-rq-row') === id)[0] || null;
  const inRow = (id, sel) => { const r = row(id); return r ? r.querySelector(sel) : null; };
  const t = {
    win, dom, CC, st, spies, events, tripped, leads, screen, settle, all, find, row, inRow, run,
    lead: (id) => leads.filter((l) => l.id === id)[0],
    html: () => raw,
    paints: () => paints,
    sec: () => find('.rq-sec'),
    secHtml: () => { const i = raw.indexOf('<div class="rq-sec'); return i < 0 ? '' : raw.slice(i); },   // the class list may go on (rq-some)
    ids: () => all('[data-rq-row]').map((r) => r.getAttribute('data-rq-row')),
    heading: () => { const h = find('.rq-h'); return h ? h.textContent : null; },
    lines: () => all('.rq-sec .cc-empty').map((e) => e.textContent).slice(1),   // the section's plain lines, after its note
    status: (id) => { const s = inRow(id, '[data-cc-status]'); return s ? s.textContent : null; },
    note: () => { const n = find('.rq-set-note'); return n ? n.textContent : null; },
    texts: (id, sel) => { const r = row(id); return r ? r.querySelectorAll(sel).map((e) => e.textContent) : []; },
    open: async () => { await CC.reload(); CC.setFilter('nextsteps'); await settle(); },
    redraw: () => CC.setFilter('nextsteps'),
    tap: async (el) => { if (!el) throw new Error('tap: that control is not on the screen'); K.click(dom, el); await settle(); },
    type: (el, text) => { if (!el) throw new Error('type: that box is not on the screen'); el.value = text; K.fire(dom, el, 'input'); },
    emit: async (name) => { (bus[name] || []).slice().forEach((f) => f({ type: name })); await settle(); },
    draft: (id, kind) => inRow(id, '[data-rq="draft"][data-rq-kind="' + kind + '"]'),
    box: (id) => inRow(id, 'textarea'),
    forged: (attrs) => { const b = dom.document.createElement('button'); Object.keys(attrs).forEach((k) => b.setAttribute(k, attrs[k])); screen.appendChild(b); return b; },
  };
  return t;
}
const off = (el) => !!el && el.hasAttribute('disabled');
const draftOf = (lead, kind, company, rep, tz) => R.drafts(lead, { company, rep, nowMs: NOW, tz: tz || EASTERN }).filter((d) => d.id === kind)[0];
const quietLead = (id, extra) => Object.assign({ id, userId: 'U', firstName: id, lastName: 'Quiet', stage: 'inspected', createdAt: ago(300), lastContactedAt: ago(25) }, extra || {});

async function block(title, fn) {
  S.section(title);
  try { await fn(); } catch (e) { S.ok(title + ' (ran to the end)', false, (e && e.stack) || e); }
}

(async () => {
  await block('1. wiring: fetched on the first Next steps render; nothing changes without the module', async () => {
    const plain = boot({ hook: false, lazy: 'none' });
    await plain.open();
    S.ok('control: the screen before this feature lists the Next steps row and no section', /data-cc-nrow="L:STEP"/.test(plain.html()) && !plain.sec() && plain.html().length > 1000);

    const absent = boot({ lazy: 'none' });
    await absent.open();
    S.ok('with no loader and no module the Next steps screen is byte for byte what it was', absent.html() === plain.html(), absent.html().length + ' vs ' + plain.html().length);

    const never = boot({ lazy: 'never' });
    await never.CC.reload();
    never.CC.setFilter('all'); await never.settle();
    never.CC.setFilter('attention'); await never.settle();
    S.ok('no file is asked for at boot or on another tab', never.spies.load.calls.length === 0, show(never.spies.load.calls));
    never.CC.setFilter('nextsteps'); await never.settle();
    const asked = never.spies.load.calls.map((c) => c[0]);
    S.ok('the first Next steps render asks for the stylesheet, the rules and the screen, in that order, once each', same(asked, ASKED), show(asked));
    S.ok('each of those files ships under docs/', ASKED.every((p) => K.exists('docs' + p.split('?')[0])));
    S.ok('a fetch that delivers nothing leaves the screen byte for byte what it was', never.html() === plain.html());
    never.redraw(); await never.settle();
    S.ok('...and the next render asks again (a failed fetch is retried)', same(never.spies.load.calls.map((c) => c[0]), ASKED.concat(ASKED)), show(never.spies.load.calls));

    const early = boot({ lazy: 'never' });
    early.CC.setFilter('nextsteps'); await early.settle();
    const ready = boot();
    ready.CC.setFilter('nextsteps'); await ready.settle();
    S.ok('before the calls have loaded nothing is asked for and no section is drawn', early.spies.load.calls.length === 0 && !early.sec() && !ready.sec() && ready.html().indexOf('Loading calls') !== -1);

    const slow = boot({ lazy: 'pending' });
    await slow.open();
    slow.redraw(); slow.redraw(); await slow.settle();
    S.ok('while a fetch is still out, more renders ask for nothing more', slow.spies.load.calls.length === 1 && slow.html() === plain.html(), show(slow.spies.load.calls));

    const real = boot({ lazy: 'real' });
    await real.open();
    S.ok('once the files arrive the section shows without another tap', !!real.sec() && same(real.ids(), QUIET), show(real.ids()));
    real.redraw(); real.redraw(); await real.settle();
    S.ok('...and nothing is fetched a second time', same(real.spies.load.calls.map((c) => c[0]), ASKED), show(real.spies.load.calls));

    // One of the two scripts fails once (a dropped connection). The loader resolves either way, so the other file runs.
    for (const lost of ['reengage-logic.js', 'reengage-queue.js']) {
      const half = boot({ lazy: 'real', lost });
      await half.open();
      S.ok('control: when ' + lost + ' fails once, the first render draws no section', !half.sec() && half.html() === plain.html() && (!half.win.NBDReengage || !half.win.NBDReengageQueue));
      half.redraw(); await half.settle();
      S.ok('...the next render asks again, and the section shows once ' + lost + ' arrives', !!half.sec() && same(half.ids(), QUIET) && same(half.spies.load.calls.map((c) => c[0]), ASKED.concat(ASKED)), show(half.spies.load.calls));
      half.redraw(); half.redraw(); await half.settle();
      S.ok('...after which nothing more is fetched (' + lost + ')', same(half.spies.load.calls.map((c) => c[0]), ASKED.concat(ASKED)), show(half.spies.load.calls));
    }

    const killed = boot({ flags: { reengageQueue: false } });
    await killed.open();
    S.ok('switched off (reengageQueue: false): no section, and the screen is byte for byte what it was', !killed.sec() && killed.html() === plain.html());
    const on = boot({ flags: { reengageQueue: true, somethingElse: false } });
    await on.open();
    S.ok('control: any other flag value leaves it on', !!on.sec());

    const viewer = boot({ claims: { role: 'viewer', companyId: 'co1' } });
    await viewer.open();
    const asViewer = viewer.win.NBDReengageQueue.section({ leads: viewer.leads, calls: [], q: '', busy: {}, snoozeId: null, nowMs: NOW, todayYmd: '2026-12-10' });
    S.ok('a viewer gets no section, on the screen or from the module itself', !viewer.sec() && asViewer === null, show(asViewer));
    const owner = boot();
    const asOwner = owner.win.NBDReengageQueue.section({ leads: owner.leads, calls: [], q: '', busy: {}, snoozeId: null, nowMs: NOW, todayYmd: '2026-12-10' });
    S.ok('control: the same call for an owner answers { html, ids }', !!asOwner && typeof asOwner.html === 'string' && same(asOwner.ids, QUIET), show(asOwner && asOwner.ids));
    const before = owner.win.NBDReengageQueue;
    owner.run('reengage-queue.js');
    S.ok('loading the file twice keeps the first copy', !!before && owner.win.NBDReengageQueue === before);

    const pages = ['docs/pro/dashboard.html', 'docs/pro/customer.html'].map((p) => K.parseTags(K.read(p)));
    const named = pages.map((p) => p.$$('script, link').filter((e) => /reengage/.test((e.attr('src') || '') + (e.attr('href') || ''))).length);
    S.ok('neither page carries a tag for these files (no boot bytes)', same(named, [0, 0]), show(named));
    const loader = K.stripJsComments(K.read(JS + 'script-loader.js'));
    S.ok('...and the script loader lists none of them in a bundle', !/reengage/.test(loader));
  });

  await block('2. the list: who is in it and what a row says', async () => {
    const t = boot();
    await t.open();
    const sec = t.sec(), list = t.find('.cc-list');
    S.ok('the section is the last thing in the list, under the Next steps rows', !!sec && !!list && list.children[list.children.length - 1] === sec && !!list.querySelector('[data-cc-nrow]'));
    S.ok('it is a labelled region', !!sec && sec.getAttribute('role') === 'region' && sec.getAttribute('aria-label') === 'Re-engage');
    S.ok('the heading names the days and counts the leads', t.heading() === 'Re-engage (21+ days quiet) 5' && t.find('.rq-h .cc-count').textContent === '5', t.heading());
    const note = t.find('.rq-sec .cc-rescue-note');
    S.ok('the note says what the list is and that nothing sends', !!note && note.textContent === 'Open leads with no activity for 21 days or more, freshest first. Each draft is yours to edit; nothing is sent until you send it from your own phone or mail.', note && note.textContent);
    S.ok('the quiet leads are listed freshest first', same(t.ids(), QUIET), show(t.ids()));
    S.ok('a lead with a Next step stays a Next steps row and is not listed again', !t.row('STEP') && t.all('[data-cc-nrow]').length === 1);
    S.ok('a closed job, a lead reached 5 days ago and a teammate\'s lead are not listed', !t.row('WON') && !t.row('FRESH') && !t.row('OTHERS'));
    S.ok('a Do Not Contact lead is counted and not listed', !t.row('DNC') && sec.textContent.indexOf('1 marked Do Not Contact is left out.') !== -1, sec.textContent.slice(-200));

    S.ok('a row: name and days quiet', same(t.texts('DANA', '.pc-who'), ['Dana Smith']) && same(t.texts('DANA', '.cc-next-due'), ['23 days quiet']), show(t.texts('DANA', '.cc-row-top')));
    S.ok('a row: stage, town and phone', same(t.texts('DANA', '.cc-nrow-meta'), ['Inspected · Florence · (859) 555-0111']), show(t.texts('DANA', '.cc-nrow-meta')));
    S.ok('a row: a confirmed source and the last touch with its day', same(t.texts('DANA', '.cc-row-sum'), ['Source: Google · Last touch: call, Nov 17']), show(t.texts('DANA', '.cc-row-sum')));
    S.ok('a town read from the address; an intake source is marked not confirmed; an inbound message is a touch',
      same(t.texts('ED', '.cc-nrow-meta'), ['Contacted · Covington']) && same(t.texts('ED', '.cc-row-sum'), ['Source: Yard sign (not confirmed) · Last touch: they reached out, Nov 10']), show(t.texts('ED', '.cc-row-sum')));
    S.ok('a text logged on the customer page reads as a text', same(t.texts('TEX', '.cc-row-sum'), ['Source not confirmed · Last touch: text, Nov 5']), show(t.texts('TEX', '.cc-row-sum')));
    S.ok('an outbound message stamp (the rep\'s own or an automatic nudge) reads "message sent", not "your reply"',
      /Last touch: message sent, Nov 15$/.test(t.texts('XSS', '.cc-row-sum')[0] || '') && t.sec().textContent.indexOf('your reply') === -1, show(t.texts('XSS', '.cc-row-sum')));
    S.ok('a lead nobody ever logged contact on says so without claiming there was none',
      same(t.texts('NOPE', '.cc-next-due'), ['45 days quiet']) && same(t.texts('NOPE', '.cc-row-sum'), ['Source not confirmed · Last touch: no contact logged since it was added Oct 26']), show(t.texts('NOPE', '.cc-row-sum')));

    const acts = t.inRow('DANA', '.cc-row-acts');
    S.ok('a row: three drafts, Call, then the Next steps actions and Lost', !!acts && same(acts.children.map((c) => c.textContent), ['Project photo', 'Testimonial', 'Seasonal check', 'Call', '✓ Done', 'Snooze ▾', 'Not this', 'Lost…']), acts && show(acts.children.map((c) => c.textContent)));
    S.ok('every button in the section is type="button"', t.all('.rq-sec button').length > 20 && t.all('.rq-sec button').every((b) => b.getAttribute('type') === 'button'));
    const call = t.inRow('DANA', 'a.cc-reach');
    S.ok('Call is a tel: link to their number, named for a screen reader', !!call && call.getAttribute('href') === 'tel:+18595550111' && call.getAttribute('aria-label') === 'Call Dana Smith');
    S.ok('no Call link without a phone number', !t.inRow('ED', 'a.cc-reach') && !t.inRow('NOPE', 'a.cc-reach'));
    const done = t.inRow('DANA', '[data-cc="ndone"]'), snooze = t.inRow('DANA', '[data-cc="nsnooze"]'), skip = t.inRow('DANA', '[data-cc="nskip"]');
    S.ok('Done / Snooze / Not this are the view\'s own buttons, on the lead\'s stand-in id', [done, snooze, skip].every((b) => !!b && b.getAttribute('data-id') === 'L:DANA') && snooze.getAttribute('aria-expanded') === 'false' && skip.getAttribute('title') === 'Hide from this list for 30 days');
    S.ok('the view names each action for a screen reader', !!done && done.getAttribute('aria-label') === 'Done for Dana Smith' && t.draft('DANA', 'season').getAttribute('aria-label') === 'Seasonal check for Dana Smith' && t.inRow('DANA', '[data-rq="lost"]').getAttribute('aria-label') === 'Lost for Dana Smith');
    const link = t.inRow('DANA', 'a.cc-nopen-page');
    S.ok('a row links to the customer page', !!link && link.getAttribute('href') === '/pro/customer.html?id=DANA' && link.textContent === 'Open customer page');
    const slot = t.inRow('DANA', '[data-cc-status]');
    S.ok('a row has the status line the view writes to', !!slot && slot.getAttribute('data-cc-status') === 'L:DANA' && slot.getAttribute('role') === 'status' && slot.textContent === '');
    S.ok('a queue row is not a Next steps row (it does not open in place)', t.all('.rq-sec [data-cc-nrow]').length === 0 && t.all('.rq-sec [data-cc="nopen"]').length === 0);
    S.ok('the settings line says the number', t.find('.rq-set') && t.find('.rq-set').textContent.indexOf('Quiet after 21 days.') === 0, t.find('.rq-set') && t.find('.rq-set').textContent);

    // a call the view loaded for the lead is a touch, even when the lead's own stamps are old
    const called = boot({ calls: [{ id: 'c1', userId: 'U', companyId: 'U', bucket: 'customer', direction: 'outbound', status: 'noted', startedAtMs: ago(1), durationSec: 60, promises: [], summary: 'talked', leadId: 'DANA', phoneDigits: '8595550111', handledAtMs: ago(1) }] });
    await called.open();
    S.ok('a call from yesterday takes the lead out of the queue', !called.row('DANA') && same(called.ids(), ['XSS', 'ED', 'TEX', 'NOPE']), show(called.ids()));

    const stepCall = boot({ calls: [{ id: 'c9', userId: 'U', companyId: 'U', bucket: 'customer', direction: 'inbound', status: 'noted', startedAtMs: ago(25), durationSec: 60, promises: [], summary: 'asked for a call back', leadId: 'TEX', phoneDigits: '8595550144', nextStep: { action: 'call_back', why: 'They asked for a call back.', by: '' } }] });
    await stepCall.open();
    S.ok('a lead whose Next step comes from an open call is a Next steps row, not a queue row', !stepCall.row('TEX') && stepCall.all('[data-cc-nrow]').length === 2 && same(stepCall.ids(), ['DANA', 'XSS', 'ED', 'NOPE']), show(stepCall.ids()));

    const kinds = boot({ leads: [
      quietLead('MAIL', { lastContactType: 'Email' }),
      quietLead('PLAIN', { lastContactedAt: ago(26) }),
      quietLead('FILE', { lastContactedAt: ago(90), lastSharedAt: ago(27) }),
      quietLead('MOVED', { lastContactedAt: ago(90), stageStartedAt: ago(28) }),
      quietLead('OLD', { createdAt: ago(500), lastContactedAt: Date.parse('2025-11-17T17:00:00Z') }),
      quietLead('SHORT', { phone: '555-0100', lastContactedAt: ago(100) }),
      quietLead('ALT', { altPhone: '(859) 555-0177', lastContactedAt: ago(101) }),
    ] });
    await kinds.open();
    const sums = ['MAIL', 'PLAIN', 'FILE', 'MOVED', 'OLD'].map((id) => kinds.texts(id, '.cc-row-sum')[0]);
    S.ok('the other touches read: email, contact logged, file shared, stage moved; a touch from another year carries the year', same(sums, [
      'Source not confirmed · Last touch: email, Nov 15', 'Source not confirmed · Last touch: contact logged, Nov 14', 'Source not confirmed · Last touch: file shared, Nov 13',
      'Source not confirmed · Last touch: stage moved, Nov 12', 'Source not confirmed · Last touch: contact logged, Nov 17, 2025']), show(sums));
    S.ok('...and a lead quiet for over a year is still listed, with its true count', same(kinds.texts('OLD', '.cc-next-due'), ['388 days quiet']), show(kinds.texts('OLD', '.cc-next-due')));
    S.ok('a number that is not ten digits gets no Call link; a second number on file does', !!kinds.row('SHORT') && !kinds.inRow('SHORT', 'a.cc-reach') && !!kinds.inRow('ALT', 'a.cc-reach') && kinds.inRow('ALT', 'a.cc-reach').getAttribute('href') === 'tel:+18595550177');

    const many = boot({ leads: Array.from({ length: 30 }, (_, i) => quietLead('Q' + String(i + 1).padStart(2, '0'), { lastContactedAt: ago(22 + i) })) });
    await many.open();
    S.ok('at most 25 rows, with the true total in the heading and a line that says so',
      many.ids().length === 25 && many.ids()[0] === 'Q01' && many.ids()[24] === 'Q25' && many.heading() === 'Re-engage (21+ days quiet) 30' && many.sec().textContent.indexOf('Showing 25 of 30. Search to find someone else.') !== -1, many.heading());
    many.type(many.find('#ccSearch'), 'q30'); await many.settle();
    S.ok('the search reaches past the cap', same(many.ids(), ['Q30']) && many.heading() === 'Re-engage (21+ days quiet) 1', show(many.ids()));

    t.type(t.find('#ccSearch'), 'dana'); await t.settle();
    S.ok('the Call Center search narrows the queue by name', same(t.ids(), ['DANA']) && t.heading() === 'Re-engage (21+ days quiet) 1', show(t.ids()));
    t.type(t.find('#ccSearch'), 'elm st'); await t.settle();
    S.ok('...and by address', same(t.ids(), ['ED']), show(t.ids()));
    t.type(t.find('#ccSearch'), 'zzz'); await t.settle();
    S.ok('no match says so', t.ids().length === 0 && same(t.lines(), [NO_MATCH]), show(t.lines()));

    const none = boot({ leads: [quietLead('NEW', { lastContactedAt: ago(2) })] });
    await none.open();
    S.ok('an empty queue says so and still shows the section', !!none.sec() && none.ids().length === 0 && none.heading() === 'Re-engage (21+ days quiet) 0' && same(none.lines(), [EMPTY]), none.sec() && show(none.lines()));

    // Leads quiet for 40 days or more that the list leaves out on purpose. An empty list is all the section knows:
    // it must not say that nobody has been quiet.
    const planned = boot({ leads: [
      { id: 'EST', userId: 'U', firstName: 'Sam', lastName: 'Step', stage: 'estimate_sent_cash', stageStartedAt: ago(40), createdAt: ago(200) },
      quietLead('SNZ', { lastContactedAt: ago(40), snoozedUntil: NOW + 3 * DAY }),
      quietLead('DUE', { lastContactedAt: ago(50), followUp: '2026-12-20' }),
      quietLead('HELD', { lastContactedAt: ago(45), nextStepHold: { action: 're_engage', untilMs: NOW + 5 * DAY, kind: 'done' } }),
      quietLead('DNC', { lastContactedAt: ago(60), doNotContact: true }),
    ] });
    await planned.open();
    const step = planned.find('[data-cc-nrow]');
    S.ok('control: none of the five is listed, and the one with a Next step says on its own row how long it has been',
      planned.ids().length === 0 && planned.heading() === 'Re-engage (21+ days quiet) 0' && !!step && step.textContent.indexOf('Estimate out 40 days with no contact since.') !== -1, step && step.textContent);
    S.ok('the empty line does not say that no lead has been quiet', planned.sec().textContent.indexOf('has been quiet') === -1, planned.sec().textContent);
    S.ok('...it says the list is empty and who is not listed here', same(planned.lines(), ['1 marked Do Not Contact is left out.', EMPTY]), show(planned.lines()));
    planned.type(planned.find('#ccSearch'), 'dnc'); await planned.settle();
    S.ok('a search that only finds a lead left out says the list has no match, not that no quiet lead matches',
      planned.ids().length === 0 && planned.sec().textContent.indexOf('No quiet lead') === -1 && same(planned.lines(), ['1 marked Do Not Contact is left out.', NO_MATCH]), show(planned.lines()));
  });

  await block('2b. the screen around the section: what the view says above it, and what it announces', async () => {
    // The view prints "No next steps right now" / "No one matches." when no Next steps row is listed. With queue rows
    // under it that sentence reads as "nothing is listed". The stylesheet hides it (this fake DOM has no CSS engine, so
    // the rule's text is pinned in block 12, and here the page it depends on): the section says it has rows, and the
    // sentence is the element just before it.
    const live = (t) => { const e = t.dom.document.getElementById('ccLive'); return e ? e.textContent : null; };
    const before = (t) => { const kids = t.find('.cc-list').children, at = kids.indexOf(t.sec()); return at > 0 ? kids[at - 1] : null; };
    const classes = (el) => String((el && el.getAttribute('class')) || '').split(/\s+/);
    const NEXT_NONE = 'No next steps right now. Every customer is either waiting on a date you set or has nothing due.';

    const quietOnly = boot({ leads: [quietLead('QA', { lastContactedAt: ago(25) }), quietLead('QB', { lastContactedAt: ago(40) })] });
    await quietOnly.open();
    S.ok('quiet leads and no Next steps row: the view says there are no next steps, and the section right under it says it has rows',
      classes(quietOnly.sec()).indexOf('rq-some') !== -1 && !!before(quietOnly) && before(quietOnly).textContent === NEXT_NONE && classes(before(quietOnly)).indexOf('cc-empty') !== -1,
      quietOnly.sec() && quietOnly.sec().getAttribute('class') + ' / ' + (before(quietOnly) && before(quietOnly).textContent));
    S.ok('...and the live region counts the rows on screen, not 0', live(quietOnly) === 'Showing 2 calls, Next steps', live(quietOnly));

    const t = boot();
    await t.open();
    S.ok('a Next steps row above and queue rows below: the section has the class, and the live region counts both lists', classes(t.sec()).indexOf('rq-some') !== -1 && live(t) === 'Showing 6 calls, Next steps', live(t));
    t.type(t.find('#ccSearch'), 'dana'); await t.settle();
    S.ok('a search that only a queue row matches: the view says "No one matches." right above that row, and the live region says 1', same(t.ids(), ['DANA']) && before(t) && before(t).textContent === 'No one matches.' && classes(t.sec()).indexOf('rq-some') !== -1 && live(t) === 'Showing 1 call, Next steps', before(t) && before(t).textContent + ' / ' + live(t));
    t.type(t.find('#ccSearch'), 'zzz'); await t.settle();
    S.ok('a search nothing matches: no row, so the section does not claim any (the view\'s own sentence is true and stays)', t.ids().length === 0 && classes(t.sec()).indexOf('rq-some') === -1 && live(t) === 'Showing 0 calls, Next steps', t.sec().getAttribute('class') + ' / ' + live(t));

    const none = boot({ leads: [quietLead('NEW', { lastContactedAt: ago(2) })] });
    await none.open();
    S.ok('nothing quiet and nothing due: no class on the section, the view\'s sentence stays, the live region says 0', classes(none.sec()).indexOf('rq-some') === -1 && !!before(none) && before(none).textContent === NEXT_NONE && live(none) === 'Showing 0 calls, Next steps', live(none));

    const many = boot({ leads: Array.from({ length: 30 }, (_, i) => quietLead('M' + String(i + 1).padStart(2, '0'), { lastContactedAt: ago(22 + i) })) });
    await many.open();
    S.ok('the live region counts the rows drawn (the cap is 25), not the lead total', many.ids().length === 25 && live(many) === 'Showing 25 calls, Next steps', live(many));

    // 62 Next steps rows: the view cuts the list at 60 and says so just above the section. That line is true and has
    // to stay, so the stylesheet may only hide the sentence that appears when there is no Next steps row at all.
    const steps = Array.from({ length: 62 }, (_, i) => ({ id: 'S' + String(i + 1).padStart(2, '0'), userId: 'U', firstName: 'Step', lastName: 'No' + (i + 1), stage: 'estimate_sent_cash', stageStartedAt: ago(30), createdAt: ago(200), phone: '(859) 555-0120' }));
    const capped = boot({ leads: steps.concat([quietLead('QC', { lastContactedAt: ago(30) })]) });
    await capped.open();
    S.ok('control: with the list cut at 60 the line above the section is "Showing the top 60 of 62", and Next steps rows are on the screen',
      capped.all('[data-cc-nrow]').length === 60 && !!before(capped) && before(capped).textContent === 'Showing the top 60 of 62. Search to find someone else.' && same(capped.ids(), ['QC']), before(capped) && before(capped).textContent);
    S.ok('...and the live region says 61 (60 Next steps rows and the one queue row)', live(capped) === 'Showing 61 calls, Next steps', live(capped));
    S.ok('a queue row is not a view row: it carries no data-cc-nrow (the stylesheet tells the two apart by that attribute)', capped.all('.rq-sec [data-cc-nrow]').length === 0 && capped.all('.rq-sec .cc-nrow').length === 1);

    // what the live region says with the module absent or switched off is what it said before this feature
    const plain = boot({ hook: false, lazy: 'none' });
    await plain.open();
    const absent = boot({ lazy: 'none' });
    await absent.open();
    const killed = boot({ flags: { reengageQueue: false } });
    await killed.open();
    S.ok('with the module absent or switched off the live region says what it said before (1 Next steps row)', live(plain) === 'Showing 1 call, Next steps' && live(absent) === live(plain) && live(killed) === live(plain), [live(plain), live(absent), live(killed)].join(' | '));

    // a person who cannot call anyone gets only the words that are true: no consent and no email address
    const callOnly = boot({ leads: [quietLead('CALL', { phone: '(859) 555-0166', lastContactedAt: ago(30) }), quietLead('BOTH', { phone: '(859) 555-0167', email: 'both@example.test', lastContactedAt: ago(31) })] });
    await callOnly.open();
    await callOnly.tap(callOnly.draft('CALL', 'season'));
    const says = callOnly.inRow('CALL', '.rq-draft').textContent;
    S.ok('a phone number, no texting consent and no email: it says to call them, and does not send them to an email draft that does not exist',
      says.indexOf('Call them.') !== -1 && says.indexOf('Use the email draft') === -1 && says.indexOf('so there is no text draft') !== -1 && says.indexOf(R.emailGate(callOnly.lead('CALL')).why) !== -1, says.slice(-400));
    await callOnly.tap(callOnly.draft('BOTH', 'season'));
    const both = callOnly.inRow('BOTH', '.rq-draft').textContent;
    S.ok('control: with an email address on file the same sentence still points at the email draft', both.indexOf(R.textGate(callOnly.lead('BOTH')).why) !== -1 && both.indexOf('Use the email draft or call them.') !== -1, both.slice(-300));
    // the other two reasons for no text draft end "Call or email them."
    const noMail = boot({ leads: [
      quietLead('SAID', { phone: '(859) 555-0170', tcpaConsent: false, lastContactedAt: ago(30) }),
      quietLead('OPTED', { phone: '(859) 555-0171', doNotText: true, lastContactedAt: ago(31) }),
      quietLead('OPTMAIL', { phone: '(859) 555-0172', doNotText: true, email: 'o@example.test', lastContactedAt: ago(32) }),
    ] });
    await noMail.open();
    for (const id of ['SAID', 'OPTED']) {
      await noMail.tap(noMail.draft(id, 'season'));
      const words = noMail.inRow(id, '.rq-draft').textContent;
      S.ok('a customer who said no to texts / is on Do Not Text, with no email address: "Call them.", not "Call or email them." (' + id + ')',
        words.indexOf('so there is no text draft. Call them.') !== -1 && words.indexOf('Call or email them') === -1, words.slice(-260));
    }
    await noMail.tap(noMail.draft('OPTMAIL', 'season'));
    const optMail = noMail.inRow('OPTMAIL', '.rq-draft').textContent;
    S.ok('control: the same customer with an email address on file is still told to call or email', optMail.indexOf(R.textGate(noMail.lead('OPTMAIL')).why) !== -1 && optMail.indexOf('Call or email them.') !== -1, optMail.slice(-260));
  });

  await block('3. row actions: Done, Not this, Snooze and Undo write through the view', async () => {
    const t = boot();
    await t.open();
    await t.tap(t.inRow('DANA', '[data-cc="ndone"]'));
    S.ok('✓ Done writes ONE update: a 7-day re_engage hold and today\'s contact stamp',
      t.spies.updateDoc.calls.length === 1 && same(t.spies.updateDoc.calls[0], ['leads/DANA', { nextStepHold: { action: 're_engage', untilMs: NOW + 7 * DAY, kind: 'done' }, lastContactedAt: 'SERVER_TS' }]), show(t.spies.updateDoc.calls));
    S.ok('...and the row leaves the queue', !t.row('DANA') && same(t.ids(), ['XSS', 'ED', 'TEX', 'NOPE']) && t.heading() === 'Re-engage (21+ days quiet) 4', show(t.ids()));
    const toast = t.spies.toast.calls[0] && t.spies.toast.calls[0][0];
    S.ok('...with the usual Undo toast', !!toast && toast.message === 'Done: Dana Smith' && typeof toast.undoAction === 'function', show(toast));
    await toast.undoAction(); await t.settle();
    S.ok('Undo puts the lead\'s three fields back and the row returns',
      same(t.spies.updateDoc.calls[1], ['leads/DANA', { nextStepHold: null, lastContactedAt: ago(23), followUp: '' }]) && same(t.ids(), QUIET), show(t.spies.updateDoc.calls[1]));

    await t.tap(t.inRow('ED', '[data-cc="nskip"]'));
    S.ok('Not this writes a 30-day re_engage hold and no contact stamp',
      same(t.spies.updateDoc.calls[2], ['leads/ED', { nextStepHold: { action: 're_engage', untilMs: NOW + 30 * DAY, kind: 'skip' } }]) && !t.row('ED'), show(t.spies.updateDoc.calls[2]));
    S.ok('...and its toast reads right for this list', t.spies.toast.calls[1][0].message === 'Hidden for 30 days');

    await t.tap(t.inRow('TEX', '[data-cc="nsnooze"]'));
    const group = t.inRow('TEX', '.cc-nsnooze');
    S.ok('Snooze opens the same three choices the Next steps rows offer', !!group && same(group.children.map((b) => [b.textContent, b.getAttribute('data-cc'), b.getAttribute('data-arg'), b.getAttribute('data-id')]),
      [['Tomorrow', 'nsnoozeset', '1', 'L:TEX'], ['3 days', 'nsnoozeset', '3', 'L:TEX'], ['1 week', 'nsnoozeset', '7', 'L:TEX'], ['Cancel', 'nsnooze', null, 'L:TEX']]) && t.inRow('TEX', '[data-cc="nsnooze"]').getAttribute('aria-expanded') === 'true', group && show(group.children.map((b) => b.textContent)));
    S.ok('...on that row only', t.all('.cc-nsnooze').length === 1);
    await t.tap(t.inRow('TEX', '[data-cc="nsnoozeset"][data-arg="3"]'));
    S.ok('a snooze writes the hold on every step and the follow-up date',
      same(t.spies.updateDoc.calls[3], ['leads/TEX', { nextStepHold: { action: '*', untilMs: Date.parse('2026-12-13T00:00:00'), kind: 'snooze' }, followUp: '2026-12-13' }]) && !t.row('TEX'), show(t.spies.updateDoc.calls[3]));
    S.ok('...and says until when', t.spies.toast.calls[2][0].message === 'Snoozed Tess Text to 2026-12-13');

    await t.tap(t.find('[data-cc="ndone"][data-id="L:STEP"]'));
    S.ok('control: Done on a Next steps row still holds that row\'s own step', same(t.spies.updateDoc.calls[4][1].nextStepHold, { action: 'follow_up_estimate', untilMs: NOW + 7 * DAY, kind: 'done' }), show(t.spies.updateDoc.calls[4]));
    S.ok('each tap and the Undo was one lead write, and nothing else went out', t.spies.updateDoc.calls.length === 5 && t.spies.callable.calls.length === 0 && t.spies.share.calls.length === 0 && t.spies.setDoc.calls.length === 0);

    const left = boot();
    await left.open();
    await left.tap(left.draft('DANA', 'season'));
    await left.tap(left.inRow('DANA', '[data-rq="copy"]'));
    S.ok('control: a draft is open on the row and its status line has words', left.all('.rq-draft').length === 1 && left.status('DANA') === 'Copied.');
    await left.tap(left.inRow('DANA', '[data-cc="ndone"]'));
    await left.spies.toast.calls[0][0].undoAction(); await left.settle();
    S.ok('a lead that left the list and came back has no draft open and no old words', !!left.row('DANA') && left.all('.rq-draft').length === 0 && left.status('DANA') === '', left.status('DANA'));

    const down = boot();
    await down.open();
    down.st.updateFails = true;
    await down.tap(down.inRow('DANA', '[data-cc="ndone"]'));
    S.ok('a write that does not land says so and keeps the row', down.status('DANA') === 'Could not save it. Try again.' && !!down.row('DANA') && down.spies.toast.calls.length === 0, down.status('DANA'));

    const busy = boot();
    await busy.open();
    let release;
    busy.st.hold = new Promise((r) => { release = r; });
    await busy.tap(busy.inRow('DANA', '[data-cc="ndone"]'));
    busy.redraw();
    const held = busy.row('DANA') ? busy.row('DANA').querySelectorAll('button') : [];
    S.ok('while a row\'s write is out, a redraw shows every one of its buttons disabled', held.length === 7 && held.every(off) && !off(busy.inRow('ED', '[data-cc="ndone"]')), held.map(off).join());
    K.click(busy.dom, busy.draft('DANA', 'season')); K.click(busy.dom, busy.inRow('DANA', '[data-rq="lost"]'));
    await busy.settle();
    S.ok('...and a tap on one of them does nothing', busy.all('.rq-draft').length === 0 && busy.spies.move.calls.length === 0);
    busy.st.hold = null; release(); await busy.settle();
    S.ok('...and the row leaves once it lands', !busy.row('DANA') && busy.spies.updateDoc.calls.length === 1);
  });

  await block('4. Lost: the pipeline\'s own move, once', async () => {
    const t = boot();
    await t.open();
    const n = t.paints();
    await t.tap(t.inRow('DANA', '[data-rq="lost"]'));
    S.ok('Lost calls moveCard(id, "lost") once', same(t.spies.move.calls, [['DANA', 'lost']]), show(t.spies.move.calls));
    S.ok('a committed move redraws the list and the row is gone', t.paints() > n && !t.row('DANA') && same(t.ids(), ['XSS', 'ED', 'TEX', 'NOPE']), show(t.ids()));
    S.ok('...and this file wrote nothing itself', t.spies.updateDoc.calls.length === 0 && t.spies.setDoc.calls.length === 0);
    for (const id of ['WON', 'OTHERS', 'STEP', 'DNC', 'GONE']) await t.tap(t.forged({ 'data-rq': 'lost', 'data-rq-id': id }));
    S.ok('a made-up Lost tap for a lead that is not in the list moves nobody', t.spies.move.calls.length === 1, show(t.spies.move.calls));

    t.st.move = undefined;
    const m = t.paints();
    await t.tap(t.inRow('ED', '[data-rq="lost"]'));
    S.ok('a move that was cancelled or refused redraws nothing and keeps the row', same(t.spies.move.calls[1], ['ED', 'lost']) && t.paints() === m && !!t.row('ED'));
    t.st.move = false;
    await t.tap(t.inRow('ED', '[data-rq="lost"]'));
    S.ok('...and so does a plain false', t.spies.move.calls.length === 3 && t.paints() === m && !!t.row('ED'));
    t.st.move = 'throw';
    await t.tap(t.inRow('ED', '[data-rq="lost"]'));
    S.ok('a move that throws keeps the row and says where to do it', !!t.row('ED') && /Open their page to mark them lost\.$/.test(t.status('ED') || ''), t.status('ED'));

    let release;
    t.st.move = true; t.st.hold = new Promise((r) => { release = r; });
    K.click(t.dom, t.inRow('TEX', '[data-rq="lost"]')); K.click(t.dom, t.inRow('TEX', '[data-rq="lost"]'));
    await t.settle();
    const during = t.spies.move.calls.length;
    t.st.hold = null; release(); await t.settle();
    S.ok('a double tap is one move', during === 5 && t.spies.move.calls.length === 5 && same(t.spies.move.calls[4], ['TEX', 'lost']) && !t.row('TEX'), String(during));

    const bare = boot();
    delete bare.win.moveCard;
    await bare.open();
    await bare.tap(bare.inRow('DANA', '[data-rq="lost"]'));
    S.ok('with no pipeline on the page it says where to do it instead', bare.status('DANA') === 'Open their page to mark them lost.' && !!bare.row('DANA'), bare.status('DANA'));
  });

  await block('5. drafts: three editable drafts, the consent gates, and the hand-off', async () => {
    const t = boot();
    await t.open();
    const dana = t.lead('DANA');
    S.ok('no draft is open to start with', t.all('.rq-draft').length === 0 && ['project', 'review', 'season'].every((k) => t.draft('DANA', k).getAttribute('aria-expanded') === 'false'));
    t.draft('DANA', 'season').focus();
    await t.tap(t.draft('DANA', 'season'));
    const want = draftOf(dana, 'season', 'Acme Roofing', 'Riley');
    S.ok('control: the rules give this tenant a winter draft with no part to fill in', /^Hi Dana, this is Riley with Acme Roofing\. Winter /.test(want.text) && !R.hasPlaceholder(want.text) && want.text.endsWith(R.STOP_LINE), want.text);
    S.ok('Seasonal check opens that draft, in an editable box', t.all('.rq-draft').length === 1 && !!t.box('DANA') && t.box('DANA').textContent === want.text && !t.box('DANA').hasAttribute('readonly') && t.box('DANA').getAttribute('maxlength') === '600', t.box('DANA') && t.box('DANA').textContent);
    const label = t.inRow('DANA', 'label');
    S.ok('the box is labelled, and the group names the draft and the customer', !!label && label.textContent === 'Message (edit before you use it)' && label.getAttribute('for') === t.box('DANA').getAttribute('id') && t.inRow('DANA', '.rq-draft').getAttribute('aria-label') === 'Seasonal check draft for Dana Smith');
    S.ok('its button says it is open, the other two do not, and the row is marked open', t.draft('DANA', 'season').getAttribute('aria-expanded') === 'true' && t.draft('DANA', 'project').getAttribute('aria-expanded') === 'false' && t.row('DANA').classList.contains('is-open') && !t.row('ED').classList.contains('is-open'));
    S.ok('after a tap or a click the cursor stays on the button that opened it (the keyboard case is in block 5c)', t.dom.document.activeElement === t.draft('DANA', 'season'));
    const go = () => ['sms', 'mail', 'copy'].map((a) => t.inRow('DANA', '[data-rq="' + a + '"]'));
    S.ok('with consent, a phone and an email: Messages, Mail, Copy and Close', same(t.texts('DANA', '.rq-draft button'), ['Check and open in Messages', 'Open in Mail', 'Copy', 'Close']) && go().every((b) => !off(b)), show(t.texts('DANA', '.rq-draft button')));
    S.ok('it says what the Messages button does', t.inRow('DANA', '.rq-draft').textContent.indexOf('Checks Do Not Text, consent and texting hours first, then opens Messages with this written. You press Send there.') !== -1);
    S.ok('the bracket hint is hidden while nothing is left to fill in', !!t.inRow('DANA', '.rq-fill') && t.inRow('DANA', '.rq-fill').hasAttribute('hidden'));
    S.ok('opening a draft wrote and sent nothing', t.spies.updateDoc.calls.length === 0 && t.spies.share.calls.length === 0 && t.spies.callable.calls.length === 0);

    await t.tap(t.draft('DANA', 'project'));
    const photo = draftOf(dana, 'project', 'Acme Roofing', 'Riley');
    S.ok('another draft replaces it', t.all('.rq-draft').length === 1 && t.box('DANA').textContent === photo.text && t.draft('DANA', 'project').getAttribute('aria-expanded') === 'true' && t.draft('DANA', 'season').getAttribute('aria-expanded') === 'false');
    S.ok('the button of the open draft says what it controls (its box); the other two say nothing', t.draft('DANA', 'project').getAttribute('aria-controls') === 'rqText-DANA' && !!t.dom.document.getElementById('rqText-DANA') && !t.draft('DANA', 'review').hasAttribute('aria-controls') && !t.draft('DANA', 'season').hasAttribute('aria-controls'));
    S.ok('while a [bracket] is left the box is described by the line that says to fill it in', t.box('DANA').getAttribute('aria-describedby') === 'rqFill-DANA' && !!t.dom.document.getElementById('rqFill-DANA') && t.dom.document.getElementById('rqFill-DANA').textContent === 'Fill in the parts in [brackets] first.', t.box('DANA').getAttribute('aria-describedby'));
    S.ok('a draft with a [part to fill in] cannot be handed off yet, and says why', go().every(off) && !t.inRow('DANA', '.rq-fill').hasAttribute('hidden') && t.inRow('DANA', '.rq-fill').textContent === 'Fill in the parts in [brackets] first.' && !off(t.inRow('DANA', '[data-rq="close"]')));
    S.ok('the draft\'s own tip shows', same(t.texts('DANA', '.rq-hint'), [photo.hint]) && /Attach the photo in Messages/.test(photo.hint), show(t.texts('DANA', '.rq-hint')));
    await t.tap(t.inRow('DANA', '[data-rq="sms"]'));
    S.ok('tapping a disabled hand-off does nothing', t.spies.share.calls.length === 0);
    for (const a of ['sms', 'mail', 'copy']) await t.tap(t.forged({ 'data-rq': a }));
    S.ok('...and neither does a made-up hand-off tap while a bracket remains', t.spies.share.calls.length === 0 && t.spies.clip.calls.length === 0);

    const n = t.paints();
    t.type(t.box('DANA'), 'Hi Dana, we just finished a roof on Oak St. Want to see it?');
    S.ok('typing does not redraw (the caret stays put)', t.paints() === n);
    S.ok('...and once no bracket is left the hand-offs open up and the hint goes', go().every((b) => !off(b)) && t.inRow('DANA', '.rq-fill').hasAttribute('hidden'));
    S.ok('...and the box is no longer described by a line that is not shown (a screen reader reads a hidden line it is pointed at)', !t.box('DANA').hasAttribute('aria-describedby'), t.box('DANA').getAttribute('aria-describedby'));
    t.type(t.box('DANA'), 'Hi Dana [name the street]');
    S.ok('a bracket typed back in closes them again', go().every(off) && !t.inRow('DANA', '.rq-fill').hasAttribute('hidden') && t.box('DANA').getAttribute('aria-describedby') === 'rqFill-DANA');
    t.type(t.box('DANA'), '   ');
    S.ok('an empty message cannot be handed off', go().every(off));
    const typed = 'Hi Dana, edited by hand. <b>Oak St</b> & more';
    t.type(t.box('DANA'), typed);
    t.redraw(); t.redraw();
    S.ok('what was typed survives a redraw from anywhere', t.box('DANA').textContent === typed && t.draft('DANA', 'project').getAttribute('aria-expanded') === 'true' && go().every((b) => !off(b)), t.box('DANA').textContent);
    await t.tap(t.inRow('ED', '[data-cc="nsnooze"]'));
    S.ok('...and one from another row\'s button', !!t.inRow('ED', '.cc-nsnooze') && t.box('DANA').textContent === typed);

    await t.tap(t.inRow('DANA', '[data-rq="sms"]'));
    S.ok('Check and open in Messages calls NBDPhoneShare.share once, with the edited text and the reengage source',
      t.spies.share.calls.length === 1 && same(t.spies.share.calls[0][0], { text: typed, phone: '(859) 555-0111', leadId: 'DANA', preferSms: true, source: 'reengage' }), show(t.spies.share.calls));
    S.ok('after the rep says it went out, the row says what to do next', t.status('DANA') === SENT, t.status('DANA'));
    S.ok('a hand-off stamps nothing on the lead and the row stays', t.spies.updateDoc.calls.length === 0 && t.spies.setDoc.calls.length === 0 && !!t.row('DANA') && t.box('DANA').textContent === typed, show(t.spies.updateDoc.calls));
    t.redraw();
    S.ok('...and that line is still there after a redraw', t.status('DANA') === SENT);

    t.st.share = { shared: true, via: 'email' };
    await t.tap(t.inRow('DANA', '[data-rq="mail"]'));
    S.ok('Open in Mail hands the email form to the same hand-off: their address, the draft\'s subject, no phone number',
      same(t.spies.share.calls[1][0], { text: R.emailBody(typed), email: 'dana@example.test', subject: photo.subject, leadId: 'DANA', preferSms: true, source: 'reengage' }) && !('phone' in t.spies.share.calls[1][0]) &&
      photo.subject.length > 5 && t.status('DANA') === 'Sent from your mail app. Tap ✓ Done to clear them from this list.', show(t.spies.share.calls[1]));

    t.st.share = { shared: false, via: null, blocked: true, code: 'quiet_hours', reason: 'It is outside texting hours for <b>this</b> customer.' };
    await t.tap(t.inRow('DANA', '[data-rq="sms"]'));
    S.ok('a "no" from the check shows the reason, as words', t.status('DANA') === 'It is outside texting hours for <b>this</b> customer.' && t.all('.rq-sec b').length === 0, t.status('DANA'));
    t.redraw();
    S.ok('...still as words after a redraw', t.status('DANA') === 'It is outside texting hours for <b>this</b> customer.' && t.all('.rq-sec b').length === 0);
    t.st.share = { shared: false, via: null, cancelled: true };
    await t.tap(t.inRow('DANA', '[data-rq="sms"]'));
    S.ok('a text the rep did not send says so and keeps the message', t.status('DANA') === 'Not sent. The message is still here.' && t.box('DANA').textContent === typed, t.status('DANA'));
    t.st.share = { shared: false, via: null, needsTap: true };
    await t.tap(t.inRow('DANA', '[data-rq="sms"]'));
    S.ok('a hand-off that needs a fresh tap asks for one', t.status('DANA') === 'Tap the button again to open it.', t.status('DANA'));
    t.st.share = 'throw';
    await t.tap(t.inRow('DANA', '[data-rq="sms"]'));
    S.ok('a hand-off that throws reads as not sent, and the buttons work again', t.status('DANA') === 'Not sent. The message is still here.' && go().every((b) => !off(b)), t.status('DANA'));

    let release;
    t.st.share = { shared: true, via: 'sms' }; t.st.hold = new Promise((r) => { release = r; });
    const calls = t.spies.share.calls.length;
    K.click(t.dom, t.inRow('DANA', '[data-rq="sms"]')); K.click(t.dom, t.inRow('DANA', '[data-rq="sms"]')); K.click(t.dom, t.inRow('DANA', '[data-rq="mail"]'));
    K.click(t.dom, t.forged({ 'data-rq': 'sms' })); K.click(t.dom, t.forged({ 'data-rq': 'mail' }));
    await t.settle();
    S.ok('a double tap is one hand-off, and its buttons wait', t.spies.share.calls.length === calls + 1 && go().every(off), String(t.spies.share.calls.length - calls));
    t.st.hold = null; release(); await t.settle();
    S.ok('...then they come back', go().every((b) => !off(b)) && t.status('DANA') === SENT);

    await t.tap(t.inRow('DANA', '[data-rq="copy"]'));
    S.ok('Copy puts the edited text on the clipboard and says so', same(t.spies.clip.calls, [[typed]]) && t.status('DANA') === 'Copied.', show(t.spies.clip.calls));
    t.st.clipFails = true;
    await t.tap(t.inRow('DANA', '[data-rq="copy"]'));
    S.ok('a clipboard that refuses says so', t.status('DANA') === 'Could not copy. Select the text and copy it.', t.status('DANA'));

    t.type(t.box('DANA'), 'x'.repeat(700));
    t.st.share = { shared: false, via: null, cancelled: true };
    await t.tap(t.inRow('DANA', '[data-rq="sms"]'));
    S.ok('a message is never longer than 600 characters when it leaves', t.spies.share.calls[t.spies.share.calls.length - 1][0].text === 'x'.repeat(600));

    t.inRow('DANA', '[data-rq="close"]').focus();
    await t.tap(t.inRow('DANA', '[data-rq="close"]'));
    S.ok('Close shuts the draft and puts focus back on its button', t.all('.rq-draft').length === 0 && t.draft('DANA', 'project').getAttribute('aria-expanded') === 'false' && t.dom.document.activeElement === t.draft('DANA', 'project') && !t.row('DANA').classList.contains('is-open'));
    await t.tap(t.draft('DANA', 'review'));
    await t.tap(t.draft('DANA', 'review'));
    S.ok('tapping an open draft\'s button again closes it', t.all('.rq-draft').length === 0);

    await t.tap(t.forged({ 'data-rq': 'draft', 'data-rq-id': 'OTHERS', 'data-rq-kind': 'season' }));
    await t.tap(t.forged({ 'data-rq': 'draft', 'data-rq-id': 'WON', 'data-rq-kind': 'season' }));
    await t.tap(t.forged({ 'data-rq': 'draft', 'data-rq-id': 'DANA', 'data-rq-kind': 'made-up' }));
    S.ok('a made-up draft tap for a lead that is not in the list, or for a draft that does not exist, opens nothing', t.all('.rq-draft').length === 0);

    // email only: no texting consent on file
    await t.tap(t.draft('ED', 'season'));
    const ed = t.lead('ED'), edWant = draftOf(ed, 'season', 'Acme Roofing', 'Riley');
    S.ok('no texting consent on file: no Messages button; Mail and Copy only', same(t.texts('ED', '.rq-draft button'), ['Open in Mail', 'Copy', 'Close']), show(t.texts('ED', '.rq-draft button')));
    S.ok('...the draft starts in its email form, without the STOP line', t.box('ED').textContent === R.emailBody(edWant.text) && t.box('ED').textContent.indexOf('STOP') === -1 && !t.box('ED').hasAttribute('readonly'), t.box('ED').textContent);
    S.ok('...and it says why there is no text draft', t.inRow('ED', '.rq-draft').textContent.indexOf(R.textGate(ed).why) !== -1 && R.textGate(ed).why.length > 20);
    t.st.share = { shared: true, via: 'email' }; t.st.clipFails = false;
    const mailsBefore = t.spies.share.calls.length;
    await t.tap(t.inRow('ED', '[data-rq="mail"]'));
    const edMail = t.spies.share.calls[mailsBefore] && t.spies.share.calls[mailsBefore][0];
    S.ok('...Open in Mail hands over exactly that, to their address, with no phone number', t.spies.share.calls.length === mailsBefore + 1 &&
      same(edMail, { text: R.emailBody(edWant.text), email: 'ed@example.test', subject: edWant.subject, leadId: 'ED', preferSms: true, source: 'reengage' }), show(edMail));
    await t.tap(t.inRow('ED', '[data-rq="copy"]'));
    S.ok('...and Copy copies the email form', t.spies.clip.calls[t.spies.clip.calls.length - 1][0] === R.emailBody(edWant.text) && t.status('ED') === 'Copied.', t.status('ED'));
    await t.tap(t.draft('ED', 'project'));
    S.ok('...and the photo tip does not point at Messages', same(t.texts('ED', '.rq-hint'), ['Attach the photo to the email. Use one that the homeowner said you could share.']), show(t.texts('ED', '.rq-hint')));
    const sharesBefore = t.spies.share.calls.length;
    await t.tap(t.forged({ 'data-rq': 'sms', 'data-rq-id': 'ED' }));
    S.ok('a made-up Messages tap for that customer is refused with the reason, and nothing opens', t.spies.share.calls.length === sharesBefore && t.status('ED') === R.textGate(ed).why, t.status('ED'));

    // a phone number but no written consent, and no email: talking points only
    await t.tap(t.draft('TEX', 'season'));
    const tex = t.lead('TEX');
    S.ok('a phone number but no written texting consent and no email: no Messages, no Mail and no Copy', same(t.texts('TEX', '.rq-draft button'), ['Close']), show(t.texts('TEX', '.rq-draft button')));
    S.ok('...the words are the talking points for a call, in a box that can be edited', !t.box('TEX').hasAttribute('readonly') && t.box('TEX').getAttribute('data-rq-in') === 'text' && t.box('TEX').getAttribute('maxlength') === '600' && t.inRow('TEX', 'label').textContent === 'What to say on a call' && t.box('TEX').textContent === draftOf(tex, 'season', 'Acme Roofing', 'Riley').call, t.box('TEX').textContent);
    // With no email address either, "Use the email draft or call them." would point at a draft that is not there.
    const callThem = R.textGate(tex).why.replace(/ Use the email draft or call them\.$/, ' Call them.');
    S.ok('...with both reasons, the first ending "Call them." (there is no email draft to use)', callThem !== R.textGate(tex).why && t.inRow('TEX', '.rq-draft').textContent.indexOf(callThem) !== -1 && t.inRow('TEX', '.rq-draft').textContent.indexOf(R.emailGate(tex).why) !== -1 && /written texting consent/.test(R.textGate(tex).why));
    const sent = t.spies.share.calls.length, copied = t.spies.clip.calls.length;
    for (const a of ['sms', 'mail', 'copy']) await t.tap(t.forged({ 'data-rq': a, 'data-rq-id': 'TEX' }));
    S.ok('made-up hand-off taps for that customer open and copy nothing', t.spies.share.calls.length === sent && t.spies.clip.calls.length === copied);
    // (final review wave) A call is not a message: nothing can be attached or pasted into it, so its words are its own.
    for (const [k, silly] of [['project', /photo of|sending/i], ['review', /paste|after we finished/i]]) {
      await t.tap(t.draft('TEX', k));
      const spoken = draftOf(tex, k, 'Acme Roofing', 'Riley').call;
      S.ok('the ' + k + ' draft for a call: the box holds the words for a call, which promise nothing to be sent and ask for nothing to be pasted',
        typeof spoken === 'string' && spoken.length > 40 && t.box('TEX').textContent === spoken && !silly.test(t.box('TEX').textContent) && t.inRow('TEX', 'label').textContent === 'What to say on a call', t.box('TEX').textContent);
    }
    await t.tap(t.draft('NOPE', 'review'));
    S.ok('no phone and no email at all: the same editable talking points', same(t.texts('NOPE', '.rq-draft button'), ['Close']) && !t.box('NOPE').hasAttribute('readonly') && t.all('.rq-draft').length === 1);
    // a call script has [parts to fill in] too (a town, a review): they have to be fillable, and the box says so
    const FILL_CALL = 'Fill in the parts in [brackets] as you talk.';
    S.ok('a call script with a [part to fill in] says so, in words that fit a call', !t.inRow('NOPE', '.rq-fill').hasAttribute('hidden') && t.inRow('NOPE', '.rq-fill').textContent === FILL_CALL && t.box('NOPE').getAttribute('aria-describedby') === 'rqFill-NOPE', t.inRow('NOPE', '.rq-fill') && t.inRow('NOPE', '.rq-fill').textContent);
    const calling = t.paints();
    t.type(t.box('NOPE'), 'A homeowner in Union with a project like yours sent us a review. Want to hear it?');
    S.ok('...typing in it keeps what was typed, redraws nothing, and the line goes once no bracket is left', t.paints() === calling && t.inRow('NOPE', '.rq-fill').hasAttribute('hidden') && !t.box('NOPE').hasAttribute('aria-describedby'));
    t.redraw();
    S.ok('...what was typed survives a redraw', t.box('NOPE').textContent === 'A homeowner in Union with a project like yours sent us a review. Want to hear it?');
    t.type(t.box('NOPE'), 'Hi [name]');
    S.ok('...and a bracket typed back in brings the line back', !t.inRow('NOPE', '.rq-fill').hasAttribute('hidden'));
    const handed = t.spies.share.calls.length, clipped = t.spies.clip.calls.length;
    for (const a of ['sms', 'mail', 'copy']) await t.tap(t.forged({ 'data-rq': a, 'data-rq-id': 'NOPE' }));
    S.ok('an editable call script still has no hand-off: made-up taps open and copy nothing', t.spies.share.calls.length === handed && t.spies.clip.calls.length === clipped && same(t.texts('NOPE', '.rq-draft button'), ['Close']));

    const bare = boot();
    delete bare.win.NBDPhoneShare;
    await bare.open();
    await bare.tap(bare.draft('DANA', 'season'));
    await bare.tap(bare.inRow('DANA', '[data-rq="sms"]'));
    S.ok('with no hand-off on the page it says so and does nothing else', bare.status('DANA') === 'Messages and Mail cannot be opened from this page.' && bare.spies.assign.calls.length === 0 && bare.spies.callable.calls.length === 0, bare.status('DANA'));
  });

  await block('5b. Open in Mail asks the unsubscribe register first; an answer it cannot get is not a "no"', async () => {
    const refOf = (tenant, email) => 'email_suppressions/' + tenant + '__' + nodeCrypto.createHash('sha256').update(email).digest('hex');
    const UNSUB = 'They unsubscribed from email, so Mail was not opened.';
    const UNSURE = 'Could not check the email unsubscribe list, so Mail was not opened. Try again, or call them.';
    const MAILED = 'Sent from your mail app. Tap ✓ Done to clear them from this list.';
    const mailTap = (t, id) => t.tap(t.inRow(id || 'DANA', '[data-rq="mail"]'));
    const opened = async (o, id) => { const t = boot(o); await t.open(); await t.tap(t.draft(id || 'DANA', 'season')); return t; };
    const shares = (t) => t.spies.share.calls.length;
    const looked = (t) => t.spies.getDoc.calls.map((c) => c[0]);
    const mailOn = (t) => !off(t.inRow('DANA', '[data-rq="mail"]'));

    const a = await opened({});
    await mailTap(a);
    S.ok('not on the register: Mail is opened', shares(a) === 1 && a.status('DANA') === MAILED, a.status('DANA'));
    S.ok('...after one read of one document: this tenant (the uid of a solo owner) and the SHA-256 of the lower-cased address', same(looked(a), [refOf('U', 'dana@example.test')]), show(looked(a)));
    S.ok('...and the read came first', a.events.map((e) => e[0]).join() === 'lookup,share', a.events.map((e) => e[0]).join());

    const b = await opened({});
    b.st.registry = [refOf('U', 'dana@example.test')];
    await mailTap(b);
    S.ok('on the register: nothing is opened and the row says why', shares(b) === 0 && b.status('DANA') === UNSUB, b.status('DANA'));
    S.ok('...the draft stays open with its text, and the buttons come back', !!b.box('DANA') && ['sms', 'mail', 'copy'].every((x) => !off(b.inRow('DANA', '[data-rq="' + x + '"]'))));
    await b.tap(b.inRow('DANA', '[data-rq="sms"]'));
    S.ok('...texting is another channel with its own server check: still handed off', shares(b) === 1 && b.spies.share.calls[0][0].leadId === 'DANA' && 'phone' in b.spies.share.calls[0][0] && looked(b).length === 1);
    b.redraw();
    S.ok('...and the words survive a redraw as words', b.status('DANA') === SENT && b.all('.rq-sec b').length === 0, b.status('DANA'));

    const c = await opened({});
    c.st.regFails = true;
    await mailTap(c);
    S.ok('the read fails: nothing is opened and the row says it could not check', shares(c) === 0 && c.status('DANA') === UNSURE && mailOn(c), c.status('DANA'));
    c.st.regFails = false;
    await mailTap(c);
    S.ok('...once the list can be read, the same button opens it', shares(c) === 1 && c.status('DANA') === MAILED, c.status('DANA'));

    const d = await opened({ claims: null });
    await mailTap(d);
    S.ok('claims not loaded (which company is not known): no read, nothing opened', looked(d).length === 0 && shares(d) === 0 && d.status('DANA') === UNSURE, d.status('DANA'));
    const e = await opened({});
    delete e.win.getDoc;
    await mailTap(e);
    S.ok('no way to read the register on this page: nothing is opened', shares(e) === 0 && e.status('DANA') === UNSURE, e.status('DANA'));
    const e2 = await opened({});
    e2.win.crypto = undefined;
    await mailTap(e2);
    S.ok('no SHA-256 on this page: nothing is opened', shares(e2) === 0 && looked(e2).length === 0 && e2.status('DANA') === UNSURE, e2.status('DANA'));
    const e3 = await opened({});
    e3.win.getDoc = () => { throw new Error('sync failure'); };
    await mailTap(e3);
    S.ok('a read that throws at once is the same: nothing is opened', shares(e3) === 0 && e3.status('DANA') === UNSURE, e3.status('DANA'));

    const f = await opened({ claims: { role: 'company_admin', companyId: 'co1' } });
    f.st.registry = [refOf('co1', 'dana@example.test')];
    await mailTap(f);
    S.ok('a member of a company: the register is read under the company key, not the uid', same(looked(f), [refOf('co1', 'dana@example.test')]) && shares(f) === 0 && f.status('DANA') === UNSUB, show(looked(f)));
    const g = await opened({ claims: { role: 'company_admin', companyId: 'co1' } });
    g.st.registry = [refOf('U', 'dana@example.test')];   // filed under the uid, which is not this company's key
    await mailTap(g);
    S.ok('...another tenant\'s entry for the same address does not stop this one', shares(g) === 1);

    const h = await opened({ leads: [quietLead('MIA', { firstName: 'Mia', email: ' Mia@Example.TEST ', tcpaConsent: false })] }, 'MIA');
    h.st.registry = [refOf('U', 'mia@example.test')];
    await mailTap(h, 'MIA');
    S.ok('the address is trimmed and lower-cased before it is hashed', shares(h) === 0 && h.status('MIA') === UNSUB && same(looked(h), [refOf('U', 'mia@example.test')]), show(looked(h)));

    let release;
    const i = await opened({});
    i.st.regHold = new Promise((r) => { release = r; });
    K.click(i.dom, i.inRow('DANA', '[data-rq="mail"]')); K.click(i.dom, i.inRow('DANA', '[data-rq="mail"]')); K.click(i.dom, i.inRow('DANA', '[data-rq="sms"]'));
    await i.settle();
    S.ok('while the read is out the buttons wait, and a second tap is no second read', looked(i).length === 1 && shares(i) === 0 && ['sms', 'mail', 'copy'].every((x) => off(i.inRow('DANA', '[data-rq="' + x + '"]'))), looked(i).length + ' reads');
    i.st.regHold = null; release(); await i.settle();
    S.ok('...it comes back clear: Mail opens once and the buttons return', shares(i) === 1 && i.status('DANA') === MAILED && mailOn(i));

    const j = await opened({});
    let free;
    j.st.regHold = new Promise((r) => { free = r; });
    K.click(j.dom, j.inRow('DANA', '[data-rq="mail"]')); await j.settle();
    j.win._user = { uid: 'OTHER', displayName: 'Someone Else' };
    j.st.regHold = null; free(); await j.settle();
    S.ok('the account changed while the read was out: nothing is opened, the draft is gone and no words are on the next account\'s screen', shares(j) === 0 && j.all('.rq-draft').length === 0 && j.all('[data-cc-status]').every((el) => el.textContent === ''), show([shares(j), j.all('[data-cc-status]').map((el) => el.textContent)]));
    S.ok('nothing was written or sent by any of this', j.spies.updateDoc.calls.length + a.spies.updateDoc.calls.length + b.spies.updateDoc.calls.length === 0 && a.tripped.length + b.tripped.length + j.tripped.length === 0 && a.spies.callable.calls.length === 0);

    // (final review wave) Which register is this? Claims with no company in them read as a solo owner's, but {} is also what a failed
    // read of the claims leaves behind, and then a member of company co1 would look their own uid up, find nothing, and open Mail
    // for an address on the company's list. The company profile that is loaded says whose register it is.
    const k1 = await opened({ claims: {}, tenant: 'co1' });
    k1.st.registry = [refOf('co1', 'dana@example.test')];
    await mailTap(k1);
    S.ok('no company in the claims while the loaded profile is a company\'s: the register is not read under the uid, and nothing is opened', looked(k1).length === 0 && shares(k1) === 0 && k1.status('DANA') === UNSURE && mailOn(k1), show(looked(k1)) + ' ' + k1.status('DANA'));
    const k2 = await opened({ claims: {}, tenant: null });
    await mailTap(k2);
    S.ok('no company in the claims and no company profile loaded yet (a member and a solo owner look alike): no read, nothing opened', looked(k2).length === 0 && shares(k2) === 0 && k2.status('DANA') === UNSURE, show(looked(k2)) + ' ' + k2.status('DANA'));
    k2.st.tenant = 'U'; k2.win._companyProfileLoaded = true;
    await mailTap(k2);
    S.ok('...once the profile has loaded as this account\'s own, the same button reads the uid\'s register and opens Mail', same(looked(k2), [refOf('U', 'dana@example.test')]) && shares(k2) === 1 && k2.status('DANA') === MAILED, show(looked(k2)));
    const k3 = await opened({ claims: { role: 'company_admin', companyId: 'co1' }, tenant: 'OTHER' });
    k3.st.registry = [refOf('co1', 'dana@example.test')];
    await mailTap(k3);
    S.ok('control: a company claim is the key whatever profile happens to be in memory (the server files the register under that claim)', same(looked(k3), [refOf('co1', 'dana@example.test')]) && shares(k3) === 0 && k3.status('DANA') === UNSUB, show(looked(k3)));

    // The lead can change while the register is being read. The answer is about the address and the flags it had when the rep tapped.
    const during = async (change) => {
      const t = await opened({});
      let free;
      t.st.regHold = new Promise((r) => { free = r; });
      K.click(t.dom, t.inRow('DANA', '[data-rq="mail"]')); await t.settle();
      change(t.lead('DANA'));
      t.st.regHold = null; free(); await t.settle();
      return t;
    };
    const flagged = await during((l) => { l.emailUnsubscribed = true; });
    S.ok('flagged as unsubscribed while the register was being read: nothing is opened, the row says the gate\'s own words, and the buttons come back',
      shares(flagged) === 0 && flagged.status('DANA') === R.emailGate({ email: 'dana@example.test', emailUnsubscribed: true }).why && mailOn(flagged), flagged.status('DANA'));
    const moved = await during((l) => { l.email = 'dana.new@example.test'; });
    S.ok('the address changed while it was being read: Mail is not opened for the address that was checked, and the row says it was not sent',
      shares(moved) === 0 && moved.status('DANA') === 'Not sent. The message is still here.' && mailOn(moved), moved.status('DANA'));
    await mailTap(moved);
    S.ok('...a second tap checks the new address and opens Mail to it',
      same(looked(moved), [refOf('U', 'dana@example.test'), refOf('U', 'dana.new@example.test')]) && shares(moved) === 1 && moved.spies.share.calls[0][0].email === 'dana.new@example.test' && moved.status('DANA') === MAILED, show(looked(moved)));
    const noMail = await during((l) => { l.email = ''; });
    S.ok('the address was taken off while it was being read: nothing is opened, and the row says there is no address',
      shares(noMail) === 0 && noMail.status('DANA') === R.emailGate({ email: '' }).why, noMail.status('DANA'));
    S.ok('nothing was written or sent by any of those', [k1, k2, k3, flagged, moved, noMail].every((x) => x.spies.updateDoc.calls.length === 0 && x.tripped.length === 0 && x.spies.callable.calls.length === 0));

    // A slow answer for a draft that is no longer the one on the screen (a gap the suite let through: the line that stops it could be deleted).
    for (const how of ['closed', 'replaced by another customer\'s draft']) {
      const t = await opened({});
      let free;
      t.st.regHold = new Promise((r) => { free = r; });
      K.click(t.dom, t.inRow('DANA', '[data-rq="mail"]')); await t.settle();
      if (how === 'closed') await t.tap(t.inRow('DANA', '[data-rq="close"]'));
      else await t.tap(t.draft('ED', 'season'));
      t.st.regHold = null; free(); await t.settle();
      S.ok('the draft was ' + how + ' while the register was being read: the answer opens nothing and puts no words on any row',
        shares(t) === 0 && t.all('[data-cc-status]').every((el) => el.textContent === '') && t.all('.rq-draft').length === (how === 'closed' ? 0 : 1), show(t.all('[data-cc-status]').map((el) => el.textContent)));
    }

    // A Mail button drawn before the customer was flagged: the tap asks the gate again (the Messages button has the same test above).
    for (const flag of ['emailOptOut', 'emailUnsubscribed', 'doNotContact']) {
      const t = await opened({});
      t.lead('DANA')[flag] = true;   // after the draft was drawn, with no redraw
      await mailTap(t);
      S.ok('a Mail button drawn before the customer was flagged (' + flag + '): the tap asks again, reads nothing and opens nothing',
        looked(t).length === 0 && shares(t) === 0 && t.status('DANA') === R.emailGate(t.lead('DANA')).why && t.status('DANA').length > 20, t.status('DANA'));
    }
  });

  await block('5c. the message box: the cursor goes into it from the keyboard, and keeps its place when the view redraws', async () => {
    const kind = (t) => t.draft('DANA', 'season');
    // Enter or Space on a button is a click with no pointer behind it: detail 0. A tap or a mouse click has detail 1.
    const key = boot();
    await key.open();
    kind(key).focus();
    K.fire(key.dom, kind(key), 'click', { detail: 0 }); await key.settle();
    S.ok('opened from the keyboard: the cursor goes into the message box (it is eight buttons further on), so typing and Tab start from the words',
      key.all('.rq-draft').length === 1 && key.dom.document.activeElement === key.box('DANA') && key.box('DANA').getAttribute('id') === 'rqText-DANA', key.dom.document.activeElement && key.dom.document.activeElement.id);
    await key.tap(key.inRow('DANA', '[data-rq="close"]'));
    S.ok('...Close gives the cursor back to the button that opened it', key.all('.rq-draft').length === 0 && key.dom.document.activeElement === kind(key));
    kind(key).focus();
    K.fire(key.dom, kind(key), 'click', { detail: 0 }); await key.settle();
    kind(key).focus();
    K.fire(key.dom, kind(key), 'click', { detail: 0 }); await key.settle();
    S.ok('...and the same key on the open draft\'s button closes it and leaves the cursor on the button', key.all('.rq-draft').length === 0 && key.dom.document.activeElement === kind(key));
    const another = boot();
    await another.open();
    await another.tap(kind(another));
    another.draft('DANA', 'project').focus();
    K.fire(another.dom, another.draft('DANA', 'project'), 'click', { detail: 0 }); await another.settle();
    S.ok('...choosing another draft from the keyboard moves the cursor into that draft\'s box', another.all('.rq-draft').length === 1 && another.dom.document.activeElement === another.box('DANA') && another.draft('DANA', 'project').getAttribute('aria-expanded') === 'true');

    const tap = boot();
    await tap.open();
    kind(tap).focus();
    K.fire(tap.dom, kind(tap), 'click', { detail: 1 }); await tap.settle();
    S.ok('opened by a tap or a click: the cursor stays on the button (a phone\'s keyboard does not rise over the draft before it has been read)', tap.all('.rq-draft').length === 1 && tap.dom.document.activeElement === kind(tap) && tap.dom.document.activeElement !== tap.box('DANA'));

    // The view redraws the whole screen on events of its own (flags loading, a label changing). A redraw makes a new box: the view
    // gives it the cursor, but at the start of the words. Where the rep was is kept and put back.
    const r = boot();
    await r.open();
    await r.tap(kind(r));
    const old = r.box('DANA');
    old.focus(); old.selectionStart = 14; old.selectionEnd = 20;
    r.redraw(); await r.settle();
    const fresh = r.box('DANA');
    S.ok('control: the redraw made a new box, and the view gave it the cursor', !!fresh && fresh !== old && r.dom.document.activeElement === fresh);
    S.ok('a redraw by the view while the rep is in the message box: the new box has the same selection (typing goes on where it was, not at the start)', fresh.selectionStart === 14 && fresh.selectionEnd === 20 && fresh.selectionSets === 1, show([fresh.selectionStart, fresh.selectionEnd, fresh.selectionSets]));
    fresh.selectionStart = fresh.selectionEnd = 31;
    r.redraw(); r.redraw(); await r.settle();
    S.ok('...and again after more redraws, from where it is now', r.box('DANA').selectionStart === 31 && r.box('DANA').selectionEnd === 31 && r.dom.document.activeElement === r.box('DANA'), show([r.box('DANA').selectionStart, r.box('DANA').selectionEnd]));
    S.ok('...the draft and its words are as they were', r.all('.rq-draft').length === 1 && r.box('DANA').textContent === draftOf(r.lead('DANA'), 'season', 'Acme Roofing', 'Riley').text);

    const away = boot();
    await away.open();
    await away.tap(kind(away));
    away.box('DANA').selectionStart = 5; away.box('DANA').selectionEnd = 5;
    const search = away.find('#ccSearch'); search.focus();
    away.redraw(); await away.settle();
    S.ok('the cursor is somewhere else when the screen is redrawn: the new box is not given a selection and does not take the cursor', away.box('DANA').selectionSets === undefined && away.dom.document.activeElement === away.find('#ccSearch'), show([away.box('DANA').selectionSets, away.dom.document.activeElement && away.dom.document.activeElement.id]));

    const stolen = boot();
    await stolen.open();
    await stolen.tap(kind(stolen));
    stolen.box('DANA').focus(); stolen.box('DANA').selectionStart = 5; stolen.box('DANA').selectionEnd = 9;
    stolen.redraw();                         // the view draws the new box and gives it the cursor...
    stolen.find('#ccSearch').focus();        // ...and before the cursor is put back, it is somewhere else
    await stolen.settle();
    S.ok('the cursor went elsewhere before it could be put back: no selection is set on a box that does not have it (some browsers move the cursor there when one is)', stolen.box('DANA').selectionSets === undefined && stolen.dom.document.activeElement === stolen.find('#ccSearch'));

    const gone = boot();
    await gone.open();
    await gone.tap(kind(gone));
    gone.box('DANA').focus(); gone.box('DANA').selectionStart = 5; gone.box('DANA').selectionEnd = 9;
    gone.win._leads.forEach((l) => { if (l.id === 'DANA') l.lastContactedAt = NOW - 2 * 86400000; });   // the lead is touched: it leaves the list, and its draft with it
    gone.redraw(); await gone.settle();
    S.ok('the lead left the list while the rep was in its box: no draft, and no selection is put anywhere', gone.all('.rq-draft').length === 0 && gone.all('textarea').every((x) => x.selectionSets === undefined) && !gone.row('DANA'));
  });

  await block('6. the real phone hand-off: the server is asked first; a "no" opens nothing', async () => {
    const t = boot({ realShare: true });
    await t.open();
    await t.tap(t.draft('DANA', 'season'));
    const text = t.box('DANA').textContent;
    await t.tap(t.inRow('DANA', '[data-rq="sms"]'));
    const kinds = t.events.map((e) => e[0] + (e[0] === 'callable' ? ':' + e[2].action : ''));
    S.ok('the server check, then Messages, then "did it go out?", then the Comm Log row', same(kinds, ['callable:check', 'open', 'ask', 'callable:sent']), show(kinds));
    S.ok('the check names the customer, their number and this source', same(t.events[0][2], { action: 'check', phone: '(859) 555-0111', leadId: 'DANA', recipient: 'homeowner', source: 'reengage' }) && t.events[0][1] === 'phoneTextAction', show(t.events[0]));
    S.ok('Messages opens on the rep\'s own phone with the draft written (the iPhone-safe link)', t.events[1][1] === 'sms:8595550111?&body=' + encodeURIComponent(text), t.events[1][1]);
    S.ok('the log row carries the same words and source', t.events[3][2].body === text && t.events[3][2].source === 'reengage' && t.events[3][2].leadId === 'DANA', show(t.events[3][2]));
    S.ok('...and the row says what to do next; the lead itself is not written', t.status('DANA') === SENT && t.spies.updateDoc.calls.length === 0);

    const no = boot({ realShare: true });
    no.st.check = { ok: false, code: 'quiet_hours', reason: 'It is outside texting hours for this customer.' };
    await no.open();
    await no.tap(no.draft('DANA', 'season'));
    await no.tap(no.inRow('DANA', '[data-rq="sms"]'));
    S.ok('a "no" from the server opens nothing, asks nothing and logs nothing', same(no.events.map((e) => e[0]), ['callable']) && no.spies.assign.calls.length === 0 && no.spies.confirm.calls.length === 0, show(no.events.map((e) => e[0])));
    S.ok('...and the row shows the server\'s reason', no.status('DANA') === 'It is outside texting hours for this customer.', no.status('DANA'));

    const unsent = boot({ realShare: true });
    unsent.st.confirm = false;
    await unsent.open();
    await unsent.tap(unsent.draft('DANA', 'season'));
    await unsent.tap(unsent.inRow('DANA', '[data-rq="sms"]'));
    S.ok('Messages opened but the rep says it did not go: nothing is logged', same(unsent.events.map((e) => e[0]), ['callable', 'open', 'ask']) && unsent.status('DANA') === 'Not sent. The message is still here.', unsent.status('DANA'));

    const mail = boot({ realShare: true });
    await mail.open();
    await mail.tap(mail.draft('DANA', 'season'));
    const body = R.emailBody(mail.box('DANA').textContent);
    await mail.tap(mail.inRow('DANA', '[data-rq="mail"]'));
    S.ok('Mail reads the unsubscribe register, asks the server nothing else and opens the rep\'s own mail app', same(mail.events.map((e) => e[0]), ['lookup', 'open', 'ask']) && mail.spies.callable.calls.length === 0, show(mail.events.map((e) => e[0])));
    const href = mail.events[1][1];
    S.ok('...with their address, the subject and the email form (no STOP line)', href === 'mailto:dana@example.test?subject=' + encodeURIComponent('Your roof this winter') + '&body=' + encodeURIComponent(body) && body.indexOf('STOP') === -1 && body.length > 40, href);
    S.ok('...and asks whether the email went out', mail.events[2][1] === 'Did the email go out?' && mail.status('DANA') === 'Sent from your mail app. Tap ✓ Done to clear them from this list.', mail.status('DANA'));

    const half = boot({ realShare: true });
    await half.open();
    await half.tap(half.draft('DANA', 'season'));
    half.type(half.box('DANA'), 'Hi Dana ' + String.fromCharCode(0xD83D) + ' see you soon');
    await half.tap(half.inRow('DANA', '[data-rq="sms"]'));
    S.ok('half an emoji in the typed text is dropped, so Messages still opens', half.events.length === 4 && half.events[1][1] === 'sms:8595550111?&body=' + encodeURIComponent('Hi Dana  see you soon'), show(half.events.map((e) => e[0])) + ' ' + half.status('DANA'));
  });

  await block('7. names: the company and the rep in a draft are this tenant\'s own', async () => {
    const textFor = async (o) => {
      const t = boot(o);
      await t.open();
      await t.tap(t.draft('DANA', 'season'));
      return { t, text: t.box('DANA').textContent };
    };
    const named = await textFor({ realProfile: true, brand: { legalName: 'Oaks Roofing & Construction LLC', displayName: 'Oaks Roofing' } });
    S.ok('a tenant with a name: its own display name', named.text.indexOf('Hi Dana, this is Riley with Oaks Roofing. ') === 0, named.text);
    const legal = await textFor({ realProfile: true, brand: { legalName: 'Summit Exteriors LLC' } });
    S.ok('a tenant with only a legal name: that name', legal.text.indexOf('Hi Dana, this is Riley with Summit Exteriors LLC. ') === 0, legal.text);

    const platform = await textFor({ realProfile: true, platform: true, uid: 'PLAT' });
    const defaults = platform.t.win.NBD_COMPANY_PROFILE_DEFAULTS.brand;
    S.ok('control: the real resolver hands a tenant that never named itself the platform\'s own names', platform.t.win._brand().displayName === defaults.displayName && defaults.displayName.length > 3 && platform.t.win._isNbdPlatformTenant() === true);
    S.ok('the platform\'s own tenant: its name', platform.text.indexOf('Hi Dana, this is Riley with ' + defaults.displayName + '. ') === 0, platform.text);

    const unnamed = await textFor({ realProfile: true });
    S.ok('control: this one is not the platform tenant, and the resolver gives it no name (it never set one; was the platform\'s until 2026-12-22)', unnamed.t.win._isNbdPlatformTenant() === false && unnamed.t.win._brand().displayName === '' && unnamed.t.win._brand().legalName === '');
    S.ok('another tenant that never named itself reads as "our team", never as the platform', unnamed.text.indexOf('Hi Dana, this is Riley with our team. ') === 0 && unnamed.text.indexOf(defaults.displayName) === -1 && unnamed.text.indexOf(defaults.legalName) === -1, unnamed.text);

    const lost = boot();
    delete lost.win._brand; delete lost.win._isNbdPlatformTenant;
    await lost.open();
    await lost.tap(lost.draft('DANA', 'season'));
    S.ok('an identity that cannot be told reads as "our team"', lost.box('DANA').textContent.indexOf('Hi Dana, this is Riley with our team. ') === 0, lost.box('DANA').textContent);
    const broken = boot({ brand: null });
    broken.win._brand = () => { throw new Error('no brand'); };
    await broken.open();
    await broken.tap(broken.draft('DANA', 'season'));
    S.ok('...and so does a brand that cannot be read', broken.box('DANA').textContent.indexOf('Hi Dana, this is Riley with our team. ') === 0);

    const rep = boot();
    rep.win._userSettings = { displayName: 'Sam Sales' };
    await rep.open();
    await rep.tap(rep.draft('DANA', 'season'));
    S.ok('the rep is the first word of the name in their settings', rep.box('DANA').textContent.indexOf('Hi Dana, this is Sam with Acme Roofing. ') === 0, rep.box('DANA').textContent);
    const anon = boot();
    anon.win._user = { uid: 'U' };
    await anon.open();
    await anon.tap(anon.draft('DANA', 'season'));
    S.ok('no name on the account: the company speaks', anon.box('DANA').textContent.indexOf('Hi Dana, this is Acme Roofing. ') === 0, anon.box('DANA').textContent);
  });

  await block('8. the setting: who may change the days, what is accepted, where a save may land', async () => {
    const t = boot();
    await t.open();
    const change = t.find('[data-rq="change"]');
    S.ok('an owner sees a Change button on the settings line', !!change && change.textContent === 'Change' && t.all('[data-rq-in="days"]').length === 0);
    await t.tap(change);
    const box = t.find('[data-rq-in="days"]');
    S.ok('Change opens a number box holding today\'s value', !!box && box.getAttribute('type') === 'number' && box.getAttribute('value') === '21' && box.getAttribute('min') === '7' && box.getAttribute('max') === '365' && box.getAttribute('step') === '1' && box.getAttribute('inputmode') === 'numeric');
    const label = t.find('.rq-set label');
    S.ok('...with a visible label, Save, Cancel and a status line', !!label && label.getAttribute('for') === box.getAttribute('id') && label.textContent.length > 10 && !!t.find('[data-rq="save"]') && !!t.find('[data-rq="cancel"]') && t.find('.rq-set-note').getAttribute('role') === 'status' && !t.find('[data-rq="change"]'));
    S.ok('...and focus moves into the box', t.dom.document.activeElement === box);

    for (const bad of ['', '6', '366', '21.5', '-30', 'abc', '1e2', '0x20', '30 days', '9999']) {
      t.type(t.find('[data-rq-in="days"]'), bad);
      await t.tap(t.find('[data-rq="save"]'));
      S.ok('"' + bad + '" is refused and nothing is saved', t.note() === BAD_DAYS && t.spies.save.calls.length === 0 && !!t.find('[data-rq-in="days"]'), t.note());
    }
    t.redraw();
    S.ok('what was typed survives a redraw', t.find('[data-rq-in="days"]').getAttribute('value') === '9999', t.find('[data-rq-in="days"]').getAttribute('value'));

    t.type(t.find('[data-rq-in="days"]'), ' 30 ');
    await t.tap(t.find('[data-rq="save"]'));
    S.ok('a good number saves the WHOLE map through _saveCompanyProfile, once', same(t.spies.save.calls, [[{ reengage: { days: 30 } }]]), show(t.spies.save.calls));
    S.ok('...after asking which company this account resolves to', t.spies.resolve.calls.length === 1);
    S.ok('...then the editor closes and says it saved', t.all('[data-rq-in="days"]').length === 0 && t.note() === 'Saved for your whole company.' && t.dom.document.activeElement === t.find('[data-rq="change"]'), t.note());
    S.ok('...and the list follows the new number at once', t.heading() === 'Re-engage (30+ days quiet) 3' && same(t.ids(), ['ED', 'TEX', 'NOPE']) && t.find('.rq-set').textContent.indexOf('Quiet after 30 days.') === 0, t.heading());
    S.ok('saving the setting touched no lead and called no function', t.spies.updateDoc.calls.length === 0 && t.spies.setDoc.calls.length === 0 && t.spies.callable.calls.length === 0);

    await t.tap(t.find('[data-rq="change"]'));
    t.type(t.find('[data-rq-in="days"]'), '45');
    t.find('[data-rq="cancel"]').focus();
    await t.tap(t.find('[data-rq="cancel"]'));
    S.ok('Cancel closes it and saves nothing', t.all('[data-rq-in="days"]').length === 0 && t.spies.save.calls.length === 1 && t.heading() === 'Re-engage (30+ days quiet) 3' && t.dom.document.activeElement === t.find('[data-rq="change"]'));

    // where a save may land
    const editing = async (o) => { const x = boot(o); await x.open(); await x.tap(x.find('[data-rq="change"]')); x.type(x.find('[data-rq-in="days"]'), '30'); return x; };
    const moved = await editing();
    moved.st.resolve = 'OTHER-CO';
    await moved.tap(moved.find('[data-rq="save"]'));
    S.ok('the account now resolves to another company: nothing is written, and it says so', moved.spies.save.calls.length === 0 && moved.spies.resolve.calls.length === 1 && /Nothing was saved/.test(moved.note() || '') && moved.heading() === 'Re-engage (21+ days quiet) 5', moved.note());
    const none = await editing();
    none.st.resolve = null;
    await none.tap(none.find('[data-rq="save"]'));
    S.ok('no company resolves at all: nothing is written', none.spies.save.calls.length === 0 && /Nothing was saved/.test(none.note() || ''), none.note());
    const swapped = await editing();
    swapped.st.tenant = 'co2';
    await swapped.tap(swapped.find('[data-rq="save"]'));
    S.ok('another company\'s profile loaded under the open editor: nothing is written', swapped.spies.save.calls.length === 0);
    const unloaded = await editing();
    unloaded.win._companyProfileLoaded = false;
    await unloaded.tap(unloaded.find('[data-rq="save"]'));
    S.ok('the profile is no longer the loaded one: nothing is written', unloaded.spies.save.calls.length === 0);
    const demoted = await editing();
    demoted.win._userClaims = { role: 'sales_rep', companyId: 'U' };
    await demoted.tap(demoted.find('[data-rq="save"]'));
    S.ok('the role changed under the open editor: nothing is written', demoted.spies.save.calls.length === 0);
    const late = await editing();
    late.spies.resolve.calls.length = 0;
    late.win._resolveCompanyKey = K.spy(async () => { late.st.tenant = 'co2'; return 'U'; });
    await late.tap(late.find('[data-rq="save"]'));
    S.ok('the company changes while the check is out: nothing is written', late.spies.save.calls.length === 0 && late.win._resolveCompanyKey.calls.length === 1);

    const nodb = await editing();
    delete nodb.win.db;
    await nodb.tap(nodb.find('[data-rq="save"]'));
    S.ok('with no database on the page nothing is written, and it is not called saved', nodb.spies.save.calls.length === 0 && /Nothing was saved/.test(nodb.note() || '') && nodb.heading() === 'Re-engage (21+ days quiet) 5', nodb.note());
    const silent = await editing();
    silent.st.save = 'silent';
    await silent.tap(silent.find('[data-rq="save"]'));
    S.ok('a save that returns without saving is reported as not saved', silent.spies.save.calls.length === 1 && silent.note() === 'That did not save. Try again.' && !!silent.find('[data-rq-in="days"]') && silent.heading() === 'Re-engage (21+ days quiet) 5', silent.note());
    S.ok('...and the number typed is still in the box', silent.find('[data-rq-in="days"]').getAttribute('value') === '30');
    const denied = await editing();
    denied.st.save = 'denied';
    await denied.tap(denied.find('[data-rq="save"]'));
    S.ok('a save the rules refuse says who can change it', denied.note() === 'Only an owner or company admin can change this.' && denied.heading() === 'Re-engage (21+ days quiet) 5', denied.note());
    const down = await editing();
    down.st.save = 'down';
    await down.tap(down.find('[data-rq="save"]'));
    S.ok('a save that fails says it did not save', down.note() === 'That did not save. Try again.' && !!down.find('[data-rq-in="days"]'), down.note());
    const twice = await editing();
    let release;
    twice.st.hold = new Promise((r) => { release = r; });
    K.click(twice.dom, twice.find('[data-rq="save"]')); await twice.settle();
    const waiting = ['save', 'cancel'].map((a) => off(twice.find('[data-rq="' + a + '"]'))).concat(off(twice.find('[data-rq-in="days"]')));
    K.click(twice.dom, twice.find('[data-rq="save"]')); K.click(twice.dom, twice.find('[data-rq="cancel"]'));
    K.click(twice.dom, twice.forged({ 'data-rq': 'save' })); K.click(twice.dom, twice.forged({ 'data-rq': 'cancel' })); await twice.settle();
    twice.st.hold = null; release(); await twice.settle();
    S.ok('a double tap on Save is one save, and the editor waits for it', twice.spies.save.calls.length === 1 && same(waiting, [true, true, true]) && twice.note() === 'Saved for your whole company.', show(waiting) + ' ' + twice.note());

    // Enter in the days box is Save (a phone's "Go" key)
    const enter = await editing();
    const pressed = K.fire(enter.dom, enter.find('[data-rq-in="days"]'), 'keydown', { key: 'Enter' }); await enter.settle();
    S.ok('Enter in the days box saves it, the way the Save button does', pressed.defaultPrevented === true && same(enter.spies.save.calls, [[{ reengage: { days: 30 } }]]) && enter.note() === 'Saved for your whole company.' && enter.all('[data-rq-in="days"]').length === 0, enter.note() + ' ' + show(enter.spies.save.calls));
    const wrong = await editing();
    wrong.type(wrong.find('[data-rq-in="days"]'), '6');
    K.fire(wrong.dom, wrong.find('[data-rq-in="days"]'), 'keydown', { key: 'Enter' }); await wrong.settle();
    S.ok('...a number that is not accepted is refused the same way, and nothing is saved', wrong.note() === BAD_DAYS && wrong.spies.save.calls.length === 0);
    const other = await editing();
    for (const k of ['a', 'Tab', 'Escape', ' ']) K.fire(other.dom, other.find('[data-rq-in="days"]'), 'keydown', { key: k });
    await other.settle();
    S.ok('...no other key saves', other.spies.save.calls.length === 0 && !!other.find('[data-rq-in="days"]'));
    const typingText = await editing();
    await typingText.tap(typingText.draft('DANA', 'season'));
    const newline = K.fire(typingText.dom, typingText.box('DANA'), 'keydown', { key: 'Enter' }); await typingText.settle();
    S.ok('...and Enter in a message box is a new line, not a save', newline.defaultPrevented === false && typingText.spies.save.calls.length === 0);
    const held = await editing();
    let free;
    held.st.hold = new Promise((r) => { free = r; });
    K.fire(held.dom, held.find('[data-rq-in="days"]'), 'keydown', { key: 'Enter' }); await held.settle();
    K.fire(held.dom, held.find('[data-rq-in="days"]'), 'keydown', { key: 'Enter' }); await held.settle();
    held.st.hold = null; free(); await held.settle();
    S.ok('...Enter pressed twice while the save is out is one save', held.spies.save.calls.length === 1 && held.note() === 'Saved for your whole company.', held.spies.save.calls.length + ' ' + held.note());
    const forgedKey = boot({ claims: { role: 'viewer', companyId: 'co1' } });
    await forgedKey.open();
    const stray = forgedKey.forged({ 'data-rq-in': 'days' });
    K.fire(forgedKey.dom, stray, 'keydown', { key: 'Enter' }); await forgedKey.settle();
    S.ok('a viewer\'s made-up days box saves nothing', forgedKey.spies.save.calls.length === 0 && forgedKey.spies.resolve.calls.length === 0);
    const flags = { reengageQueue: true };
    const flipped = await editing({ flags });
    flags.reengageQueue = false;
    K.fire(flipped.dom, flipped.find('[data-rq-in="days"]'), 'keydown', { key: 'Enter' }); await flipped.settle();
    S.ok('...and Enter saves nothing once the feature has been switched off under an open editor (Save does not either)', flipped.spies.save.calls.length === 0 && flipped.spies.resolve.calls.length === 0, show(flipped.spies.save.calls));
    await flipped.tap(flipped.find('[data-rq="save"]'));
    S.ok('control: the Save button is as inert then', flipped.spies.save.calls.length === 0);

    const back = await editing();
    back.win._userClaims = { role: 'sales_rep', companyId: 'U' };
    back.redraw();
    const hidden = back.all('[data-rq-in="days"]').length === 0;
    back.win._userClaims = {};
    back.redraw();
    S.ok('an editor closed because the right went away does not reopen by itself when the right returns', hidden && back.all('[data-rq-in="days"]').length === 0 && !!back.find('[data-rq="change"]'));

    // who may change it
    const can = async (claims, o) => { const x = boot(Object.assign({ claims }, o || {})); await x.open(); return { x, section: !!x.sec(), button: !!x.find('[data-rq="change"]'), rows: x.ids().length }; };
    const yes = [
      ['a solo owner with no claims', {}, {}],
      ['an owner whose company is their own uid', { companyId: 'U' }, {}],
      ['an owner role on their own company', { role: 'owner', companyId: 'U' }, {}],
      ['the platform admin', { owner: true, role: 'admin', companyId: 'U' }, {}],
      ['a company admin', { role: 'company_admin', companyId: 'co1' }, { tenant: 'co1' }],
    ];
    for (const [who, claims, o] of yes) { const r = await can(claims, o); S.ok(who + ' may change the days', r.section && r.button, show(r.rows)); }
    const no = [
      ['a manager', { role: 'manager', companyId: 'co1' }, { tenant: 'co1' }],
      ['a sales rep', { role: 'sales_rep', companyId: 'co1' }, { tenant: 'co1' }],
      ['a team member with no role', { companyId: 'co1' }, { tenant: 'co1' }],
      ['an owner role on someone else\'s company', { role: 'owner', companyId: 'co1' }, { tenant: 'co1' }],
      ['a company admin with no company', { role: 'company_admin' }, {}],
      ['a company admin while another company\'s profile is loaded', { role: 'company_admin', companyId: 'co1' }, { tenant: 'co2' }],
      ['an account with no claims whose loaded company is not its own', {}, { tenant: 'co1' }],
      ['anyone before the company profile has loaded', {}, { tenant: null }],
      ['anyone before the claims have loaded', null, {}],
    ];
    for (const [who, claims, o] of no) {
      const r = await can(claims, o);
      S.ok(who + ' sees the list and the number, and no Change button', r.section && !r.button && r.rows > 0 && r.x.find('.rq-set').textContent.indexOf('Quiet after 21 days.') === 0, show(r));
      await r.x.tap(r.x.forged({ 'data-rq': 'change' }));
      r.x.type(r.x.forged({ 'data-rq-in': 'days' }), '30');
      await r.x.tap(r.x.forged({ 'data-rq': 'save' }));
      S.ok('...and made-up Change and Save taps open no editor and save nothing', r.x.all('.rq-set [data-rq-in="days"]').length === 0 && r.x.spies.save.calls.length === 0 && r.x.spies.resolve.calls.length === 0);
    }
    const admin = await can({ role: 'company_admin', companyId: 'co1' }, { tenant: 'co1' });
    S.ok('a company admin also sees a teammate\'s quiet lead in their company', same(admin.x.ids(), QUIET.concat('OTHERS')), show(admin.x.ids()));
    const rep = await can({ role: 'sales_rep', companyId: 'co1' }, { tenant: 'co1' });
    S.ok('...a sales rep does not', same(rep.x.ids(), QUIET), show(rep.x.ids()));
  });

  await block('8b. a save that is still out when the account changes, or when the rep has gone on to another box', async () => {
    const pause = (ms) => new Promise((r) => setTimeout(r, ms));
    const DEBT_WAIT = 700;   // more than the screen's wait after a box is left
    const editing = async (o) => { const x = boot(o); await x.open(); await x.tap(x.find('[data-rq="change"]')); x.type(x.find('[data-rq-in="days"]'), '30'); return x; };
    /** The editor open on a typed 30 and its save out on a slow connection, until land() lets it come back. */
    const out = async (o) => {
      const x = await editing(o);
      x.st.hold = new Promise((r) => { x.release = r; });
      x.set = K.spy(x.CC.setFilter); x.CC.setFilter = x.set;
      K.click(x.dom, x.find('[data-rq="save"]')); await x.settle();
      return x;
    };
    const land = async (x) => { x.st.hold = null; x.release(); await x.settle(); };
    const leave = async (x, box) => { box.blur(); K.fire(x.dom, box, 'focusout'); await pause(DEBT_WAIT); };

    // another account is on the screen when the save comes back
    const swap = async (change) => { const x = await out(); change(x); await x.emit('nbd:company-profile-loaded'); await land(x); return x; };
    const other = await swap((x) => { x.win._user = { uid: 'V', displayName: 'Vic Other' }; x.st.tenant = 'co2'; x.win._companyProfile = { reengage: { days: 22 } }; x.win._leads = [quietLead('VLEAD', { userId: 'V', lastContactedAt: ago(100) })]; });
    S.ok('control: the other company\'s screen is drawn, with its own settings line', same(other.ids(), ['VLEAD']) && other.note() !== null, show(other.ids()));
    S.ok('the account and the company change while the save is out: no words about that save on the next account\'s settings line, and no editor', other.note() === '' && other.all('[data-rq-in="days"]').length === 0, other.note());
    const sameCo = await swap((x) => { x.win._user = { uid: 'V', displayName: 'Vic Other' }; x.win._leads = [quietLead('VLEAD', { userId: 'V', lastContactedAt: ago(100) })]; });
    S.ok('another user of the same company signs in while the save is out: the save still stands, and "Saved" is not announced on their screen', sameCo.spies.save.calls.length === 1 && same(sameCo.ids(), ['VLEAD']) && sameCo.note() === '', sameCo.note());
    const early = await editing();
    let freeEarly;
    early.win._resolveCompanyKey = K.spy(async () => { await new Promise((r) => { freeEarly = r; }); return 'U'; });
    K.click(early.dom, early.find('[data-rq="save"]')); await early.settle();
    early.win._user = { uid: 'V', displayName: 'Vic Other' }; early.st.tenant = 'co2'; early.win._companyProfile = { reengage: { days: 22 } }; early.win._leads = [quietLead('VLEAD', { userId: 'V', lastContactedAt: ago(100) })];
    await early.emit('nbd:company-profile-loaded');
    freeEarly(); await early.settle();
    S.ok('...and the same when the account changes during the company check: nothing is written, and nothing is said on the next account\'s screen', early.spies.save.calls.length === 0 && early.note() === '' && same(early.ids(), ['VLEAD']), early.note());
    const failed = await out();
    failed.st.save = 'down';
    failed.win._user = { uid: 'V', displayName: 'Vic Other' }; failed.win._leads = [quietLead('VLEAD', { userId: 'V', lastContactedAt: ago(100) })];
    await land(failed);   // nothing has told the screen about the new account yet: the failed save is the first to notice
    S.ok('...and when the save fails after the account changed and before anything was drawn: the next account sees no words about it', failed.note() === '' && same(failed.ids(), ['VLEAD']) && failed.all('[data-rq-in="days"]').length === 0, failed.note());

    // the rep has gone to the Search box while the save was out
    const a = await out();
    const search = a.find('#ccSearch'); search.focus();
    const drawn = a.paints();
    await land(a);
    S.ok('the save lands and is stored: the profile holds the new number', a.spies.save.calls.length === 1 && a.win._companyProfile.reengage.days === 30);
    S.ok('the Search box keeps the cursor', a.dom.document.activeElement === search);
    S.ok('the list is not drawn again under it', a.set.calls.length === 0 && a.paints() === drawn, a.set.calls.length + ' calls');
    S.ok('the line says Saved, where it already is', a.note() === 'Saved for your whole company.', a.note());
    await leave(a, search);
    S.ok('stepping out of the box draws the list, once: the editor closed, the new number, the new list', a.set.calls.length === 1 && a.all('[data-rq-in="days"]').length === 0 && !!a.find('[data-rq="change"]') && a.heading() === 'Re-engage (30+ days quiet) 3' && a.note() === 'Saved for your whole company.', a.set.calls.length + ' calls, ' + a.heading());
    S.ok('...and it does not pull the cursor onto Change', a.dom.document.activeElement !== a.find('[data-rq="change"]'));
    await pause(DEBT_WAIT);
    S.ok('...and nothing more is owed after that', a.set.calls.length === 1);

    // a draft's message box is being typed in
    const b = await out();
    await b.tap(b.draft('DANA', 'season'));
    const msg = b.box('DANA'); msg.focus(); b.type(msg, 'Hi Dana, a few words of my own.');
    b.set.calls.length = 0;
    await land(b);
    S.ok('a message box with the cursor is left alone too: no draw, the cursor and the words kept, Saved where the line is', b.set.calls.length === 0 && b.dom.document.activeElement === msg && msg.value === 'Hi Dana, a few words of my own.' && b.note() === 'Saved for your whole company.', b.set.calls.length + ' calls, ' + b.note());

    // a save that failed, with the rep typing elsewhere: say so where the line is, and leave the editor usable
    const bad = await out();
    bad.st.save = 'down';
    bad.find('#ccSearch').focus();
    await land(bad);
    S.ok('a failed save with the cursor elsewhere: nothing is drawn, the words are on the line, and the editor is usable again where it is', bad.set.calls.length === 0 && bad.note() === 'That did not save. Try again.' && !!bad.find('[data-rq-in="days"]') && !off(bad.find('[data-rq="save"]')) && !off(bad.find('[data-rq-in="days"]')), bad.note());

    // nobody steps out of the box: the next draw by the view pays what is owed
    const d = await out();
    d.find('#ccSearch').focus();
    await land(d);
    d.find('#ccSearch').blur();
    d.CC.setFilter('nextsteps'); await d.settle();
    const after = d.set.calls.length;
    K.fire(d.dom, d.find('#ccSearch'), 'focusout'); await pause(DEBT_WAIT);
    S.ok('a draw by the view itself pays the debt: the editor is closed, and no second draw follows', after === 1 && d.set.calls.length === 1 && d.all('[data-rq-in="days"]').length === 0 && d.note() === 'Saved for your whole company.', after + ' / ' + d.set.calls.length);

    // the rep is back in a box when the wait is over: it waits for the next time they step out
    const e2 = await out();
    e2.find('#ccSearch').focus();
    await land(e2);
    const again = e2.find('#ccSearch');
    again.blur(); K.fire(e2.dom, again, 'focusout'); again.focus();
    await pause(DEBT_WAIT);
    S.ok('stepping out and straight back into a box draws nothing yet', e2.set.calls.length === 0 && e2.dom.document.activeElement === again, e2.set.calls.length + ' calls');
    await leave(e2, again);
    S.ok('...and it is drawn once they do step out', e2.set.calls.length === 1 && e2.all('[data-rq-in="days"]').length === 0);

    // a button elsewhere had the cursor: the editor still has to close, but the cursor is not pulled onto Change
    const f = await out();
    f.inRow('DANA', '[data-cc="ndone"]').focus();
    await land(f);
    S.ok('a button elsewhere: the list is drawn (the editor must close) and the cursor is not pulled onto Change', f.set.calls.length === 1 && f.all('[data-rq-in="days"]').length === 0 && f.dom.document.activeElement !== f.find('[data-rq="change"]') && f.note() === 'Saved for your whole company.', f.set.calls.length + ' calls');

    // the controls: the cursor is still in the editor's own box, or nowhere at all
    const g = await out();
    g.find('[data-rq-in="days"]').focus();
    await land(g);
    S.ok('control: the cursor in the editor\'s own box: drawn at once, Saved, and the cursor goes back to Change', g.set.calls.length === 1 && g.all('[data-rq-in="days"]').length === 0 && g.note() === 'Saved for your whole company.' && g.dom.document.activeElement === g.find('[data-rq="change"]'), g.set.calls.length + ' calls, ' + g.note());
    const h = await out();
    h.dom.document.activeElement = null;
    await land(h);
    S.ok('control: the cursor nowhere in particular: drawn at once, Saved, cursor on Change', h.set.calls.length === 1 && h.note() === 'Saved for your whole company.' && h.dom.document.activeElement === h.find('[data-rq="change"]'), h.set.calls.length + ' calls');

    // a company profile landing for the same account while the rep is typing in the Search box
    const p = boot();
    await p.open();
    p.set = K.spy(p.CC.setFilter); p.CC.setFilter = p.set;
    const typing = p.find('#ccSearch'); typing.focus();
    await p.emit('nbd:company-profile-loaded');
    S.ok('a profile lands for the same account while the rep types in the Search box: the list is not drawn under them', p.set.calls.length === 0 && p.dom.document.activeElement === typing, p.set.calls.length + ' calls');
    await leave(p, typing);
    S.ok('...it is drawn when they step out', p.set.calls.length === 1);
    const q = boot();
    await q.open();
    q.set = K.spy(q.CC.setFilter); q.CC.setFilter = q.set;
    q.find('#ccSearch').focus();
    q.win._user = { uid: 'V', displayName: 'Vic Other' }; q.win._leads = [quietLead('VLEAD', { userId: 'V', lastContactedAt: ago(100) })];
    await q.emit('nbd:company-profile-loaded');
    S.ok('control: another account\'s profile lands while the rep types: drawn at once (the last account\'s rows cannot stay)', q.set.calls.length === 1 && same(q.ids(), ['VLEAD']), q.set.calls.length + ' calls ' + show(q.ids()));

    // what the Call Center's reply-clock code reads before it draws the list by its clock
    const m = boot();
    await m.open();
    S.ok('nothing open: nothing in the section asks for the list to be left alone', m.all('[data-hold-redraw]').length === 0);
    await m.tap(m.draft('DANA', 'season'));
    S.ok('an open draft asks for it', same(m.all('[data-hold-redraw]').map((e) => e.getAttribute('class')), ['rq-draft']), show(m.all('[data-hold-redraw]').map((e) => e.getAttribute('class'))));
    m.st.share = { shared: true, via: 'sms' }; m.st.hold = new Promise((r) => { m.release = r; });
    K.click(m.dom, m.inRow('DANA', '[data-rq="sms"]')); await m.settle();
    S.ok('...and still does while its hand-off is out', m.all('[data-hold-redraw]').length === 1 && m.all('.rq-draft').length === 1);
    m.st.hold = null; m.release(); await m.settle();
    await m.tap(m.find('[data-rq="change"]'));
    S.ok('an open days editor asks for it too', same(m.all('[data-hold-redraw]').map((e) => e.getAttribute('class')).sort(), ['pc-meta rq-set', 'rq-draft']), show(m.all('[data-hold-redraw]').map((e) => e.getAttribute('class'))));
    await m.tap(m.find('[data-rq="cancel"]')); await m.tap(m.inRow('DANA', '[data-rq="close"]'));
    S.ok('both closed: nothing asks for it', m.all('[data-hold-redraw]').length === 0);
  });

  await block('9. two tenants, an account change, and the zone', async () => {
    const a = boot({ profile: { reengage: { days: 30 } } });
    const b = boot({ profile: { reengage: { days: 60 } } });
    const c = boot({ profile: { reengage: { days: '30' } } });
    await a.open(); await b.open(); await c.open();
    S.ok('a tenant set to 30 days gets its own list from the same leads', a.heading() === 'Re-engage (30+ days quiet) 3' && same(a.ids(), ['ED', 'TEX', 'NOPE']) && a.find('.rq-sec .cc-rescue-note').textContent.indexOf('Open leads with no activity for 30 days or more') === 0, a.heading());
    S.ok('a tenant set to 60 gets none of them, under a heading and a note that name its own number',
      b.heading() === 'Re-engage (60+ days quiet) 0' && b.find('.rq-sec .cc-rescue-note').textContent.indexOf('Open leads with no activity for 60 days or more') === 0 && same(b.lines(), [EMPTY]), b.heading() + ' ' + show(b.lines()));
    S.ok('a stored value that is not a whole number reads as 21', c.heading() === 'Re-engage (21+ days quiet) 5', c.heading());

    // one tab, and the company under it changes
    const t = boot();
    await t.open();
    await t.tap(t.draft('DANA', 'season'));
    await t.tap(t.find('[data-rq="change"]'));
    S.ok('control: a draft and the editor are both open', t.all('.rq-draft').length === 1 && t.all('[data-rq-in="days"]').length === 1);
    await t.tap(t.inRow('DANA', '[data-rq="copy"]'));
    S.ok('control: ...and that row has status words', t.status('DANA') === 'Copied.');
    t.st.tenant = 'co2';
    t.win._companyProfile = { reengage: { days: 22 } };
    await t.emit('nbd:company-profile-loaded');
    S.ok('another company\'s profile lands: the draft, its words and the editor are dropped, though the lead is still listed', !!t.row('DANA') && t.all('.rq-draft').length === 0 && t.status('DANA') === '' && t.all('[data-rq-in="days"]').length === 0, t.status('DANA'));
    S.ok('...and the list is that company\'s number, with no reload', t.heading() === 'Re-engage (22+ days quiet) 5' && same(t.ids(), QUIET), t.heading() + ' ' + show(t.ids()));
    t.st.tenant = 'co3';
    t.win._companyProfile = { reengage: { days: 40 } };
    await t.emit('nbd:company-profile-loaded');
    S.ok('...and again for the next one', t.heading() === 'Re-engage (40+ days quiet) 1' && same(t.ids(), ['NOPE']), t.heading() + ' ' + show(t.ids()));

    // the signed-in account changes and a stale button is tapped before any redraw
    const s = boot();
    await s.open();
    await s.tap(s.draft('DANA', 'season'));
    const staleLost = s.inRow('ED', '[data-rq="lost"]'), staleSms = s.inRow('DANA', '[data-rq="sms"]');
    s.win._user = { uid: 'V', displayName: 'Vic Other' };
    s.win._leads = [quietLead('VLEAD', { userId: 'V' }), Object.assign({}, s.lead('ED'), { userId: 'V' })];
    K.click(s.dom, staleSms); K.click(s.dom, staleLost);
    await s.settle();
    S.ok('a stale button from the last account moves nobody and opens nothing', s.spies.move.calls.length === 0 && s.spies.share.calls.length === 0);
    S.ok('...the open draft is gone and the list is the new account\'s', s.all('.rq-draft').length === 0 && same(s.ids(), ['VLEAD', 'ED']), show(s.ids()));

    // the tenant's zone decides the day
    const edge = [quietLead('EDGE', { lastContactedAt: Date.parse('2026-11-20T06:30:00Z') })];
    const east = boot({ leads: edge });
    const west = boot({ leads: edge, profile: { timeZone: 'America/Los_Angeles' } });
    await east.open(); await west.open();
    S.ok('a touch at 1:30 am Eastern on Nov 20 is 20 days ago for an Eastern tenant: not listed', east.ids().length === 0, show(east.ids()));
    S.ok('...and 21 days ago for a Pacific tenant, where it was still Nov 19: listed, with their date', same(west.ids(), ['EDGE']) && same(west.texts('EDGE', '.cc-next-due'), ['21 days quiet']) && same(west.texts('EDGE', '.cc-row-sum'), ['Source not confirmed · Last touch: contact logged, Nov 19']), show(west.texts('EDGE', '.cc-row-sum')));
  });

  await block('10. nothing is sent or written by looking, opening a draft or typing', async () => {
    const t = boot();
    await t.open();
    for (const id of QUIET) for (const kind of ['project', 'review', 'season']) {
      await t.tap(t.draft(id, kind));
      if (t.box(id) && !t.box(id).hasAttribute('readonly')) t.type(t.box(id), 'Typed for ' + id);
    }
    await t.tap(t.inRow('NOPE', '[data-rq="close"]'));
    await t.tap(t.find('[data-rq="change"]'));
    t.type(t.find('[data-rq-in="days"]'), '30');
    await t.tap(t.find('[data-rq="cancel"]'));
    await t.tap(t.inRow('DANA', '[data-cc="nsnooze"]'));
    await t.tap(t.inRow('DANA', '[data-cc="nsnooze"]'));
    t.type(t.find('#ccSearch'), 'a'); await t.settle();
    t.type(t.find('#ccSearch'), ''); await t.settle();
    for (let i = 0; i < 5; i++) t.redraw();
    await t.emit('nbd:company-profile-loaded');
    await new Promise((r) => setTimeout(r, 30));
    const counts = { fetch: t.spies.fetch.calls.length, sendBeacon: t.spies.beacon.calls.length, httpsCallable: t.spies.callable.calls.length, updateDoc: t.spies.updateDoc.calls.length, setDoc: t.spies.setDoc.calls.length,
      saveProfile: t.spies.save.calls.length, getDoc: t.spies.getDoc.calls.length, share: t.spies.share.calls.length, open: t.spies.assign.calls.length, clipboard: t.spies.clip.calls.length, moveCard: t.spies.move.calls.length, confirm: t.spies.confirm.calls.length, toast: t.spies.toast.calls.length };
    S.ok('fifteen drafts opened, typing, the settings editor, a search and redraws: no fetch, beacon, callable, write, unsubscribe-register read, share or move', Object.keys(counts).every((k) => counts[k] === 0), show(counts));
    S.ok('...and none of the CRM\'s own senders was reached', t.tripped.length === 0, show(t.tripped));
    S.ok('control: it all rendered (five rows, one draft open at a time)', same(t.ids(), QUIET) && t.all('.rq-draft').length === 0 && t.paints() > 20);
    await t.tap(t.inRow('DANA', '[data-cc="ndone"]'));
    S.ok('control: the write spy does fire when a row action is tapped', t.spies.updateDoc.calls.length === 1);
    t.win.fetch('x'); t.win.navigator.sendBeacon('x'); t.win._httpsCallable({}, 'x'); t.win.SmartFollowup.executeSuggestion();
    S.ok('control: the other spies fire too', t.spies.fetch.calls.length === 1 && t.spies.beacon.calls.length === 1 && t.spies.callable.calls.length === 1 && t.tripped.length === 1);
    const code = K.stripJsComments(K.read(JS + 'reengage-queue.js'));
    S.ok('the screen file names no network call and none of the CRM\'s senders', !/\bfetch\s*\(|XMLHttpRequest|sendBeacon|httpsCallable|executeSuggestion|sendSMS|sendEmail|sendReview|pickAndRender|smsForLead|WebSocket|EventSource/.test(code));
  });

  await block('11. every value from a lead, a tenant or a server reply is escaped', async () => {
    const hostile = quietLead('Q"><img src=y>', { firstName: 'Quote', lastName: 'Id', lastContactedAt: ago(60) });
    const t = boot({ leads: fixture('U').concat([hostile]), brand: { displayName: '<i>Acme</i> & "Sons"' } });
    t.win._user.displayName = '<u>Riley</u> Tester';
    t.win.STAGE_META.inspected.label = '<b>Inspected</b>';
    await t.open();
    const who = t.texts('XSS', '.pc-who')[0];
    S.ok('a name with markup shows as the words that were typed', who === '<img src=x onerror=alert(1)> "O\'Neil" & <b>Co</b>', who);
    S.ok('...and so do the stage, the town and the source', same(t.texts('XSS', '.cc-nrow-meta'), ['<i>odd</i> · <u>Town</u> · (859) 555-0133']) && t.texts('XSS', '.cc-row-sum')[0].indexOf('Source: <script>alert(2)</script> (not confirmed) · ') === 0, show(t.texts('XSS', '.cc-row-sum')));
    S.ok('a stage label from the tenant\'s settings is words too', same(t.texts('DANA', '.cc-nrow-meta'), ['<b>Inspected</b> · Florence · (859) 555-0111']));
    await t.tap(t.draft('XSS', 'season'));
    S.ok('the draft carries the tenant\'s and the rep\'s names as words, and leaves a markup-shaped first name out of the greeting', t.box('XSS').textContent.indexOf('Hi, this is <u>Riley</u> with <i>Acme</i> & "Sons". ') === 0, t.box('XSS').textContent);
    S.ok('the draft group is named with the words', t.inRow('XSS', '.rq-draft').getAttribute('aria-label') === 'Seasonal check draft for <img src=x onerror=alert(1)> "O\'Neil" & <b>Co</b>');
    t.type(t.box('XSS'), '</textarea><img src=z onerror=alert(3)>');
    t.redraw();
    S.ok('typed markup is repainted as the words that were typed', t.box('XSS').textContent === '</textarea><img src=z onerror=alert(3)>', t.box('XSS') && t.box('XSS').textContent);
    S.ok('no element was made from any of it', t.all('.rq-sec img, .rq-sec script, .rq-sec i, .rq-sec u, .rq-sec b').length === 0 && t.all('img').length === 0 && t.ids().length === 6);
    const out = t.secHtml();
    S.ok('...and the HTML the section wrote holds no raw tag from the data', out.length > 2000 && !/<img|<script|<i>|<u>|<b>|<\/textarea><img/.test(out) && out.indexOf('data-rq-row="Q&quot;&gt;&lt;img src=y&gt;"') !== -1, out.slice(0, 300));
    const tags = K.parseTags(out).all;
    S.ok('the section carries no inline handler and no inline styling', tags.length > 60 && tags.every((e) => Object.keys(e.attrs).every((k) => !/^on/.test(k) && k !== 'style')));
    S.ok('a profile holding markup where the number belongs reads as 21', (await (async () => { const x = boot({ profile: { reengage: { days: '<img src=q>' } } }); await x.open(); return x.heading(); })()) === 'Re-engage (21+ days quiet) 5');
  });

  await block('12. the stylesheet', async () => {
    const rules = K.cssRules(K.read(SHEET));
    const decl = (sel, media) => K.cssRule(rules, sel, media ? { media } : undefined) || {};
    S.ok('the stylesheet has rules', rules.length >= 8, String(rules.length));
    S.ok('anything marked hidden inside the section is not shown', decl('.rq-sec [hidden]').display === 'none');
    const px = (v) => parseFloat(String(v || '0'));
    S.ok('the message box is 16px text (an iPhone does not zoom) and tall enough to tap', px(decl('.rq-text')['font-size']) >= 16 && px(decl('.rq-text')['min-height']) >= 44, show(decl('.rq-text')));
    S.ok('the number box is a 44px target with 16px text', px(decl('.rq-days')['min-height']) >= 44 && px(decl('.rq-days')['font-size']) >= 16, show(decl('.rq-days')));
    S.ok('a row\'s buttons wrap instead of squeezing eight into one line', decl('.cc-nrow.rq-row .cc-row-acts')['flex-wrap'] === 'wrap', show(decl('.cc-nrow.rq-row .cc-row-acts')));
    // Outside the opened Next steps detail this link is not a .btn, so nothing else colours it: left alone it is
    // the browser's own link blue, 1.4:1 against the navy panel.
    const page = decl('.rq-row .cc-nopen-page');
    S.ok('the customer-page link takes the row\'s text colour, not the browser\'s link blue', /^(inherit|currentcolor|var\()/i.test(page.color || ''), show(page));
    // (round 2 of the review: how the section looks on a phone and on each theme)
    S.ok('the heading\'s count is not dimmed: the view\'s .cc-count at .85 opacity is under 4.5:1 on the light themes', decl('.rq-h .cc-count').opacity === '1', show(decl('.rq-h .cc-count')));
    S.ok('the message box is tall enough for a whole draft on a phone (the longest, with its STOP line, is 8 lines at 360px and 10 at 320px; measured in Chromium)',
      px(decl('.rq-text')['min-height']) >= 200 && px(decl('.rq-text', '(max-width:359px)')['min-height']) >= 240, show(decl('.rq-text')) + ' ' + show(decl('.rq-text', '(max-width:359px)')));
    // (final review wave) The page's own ring (ui-primitives.css, --ui-focus) is written with :where(), so it has no weight: the global
    // :focus-visible of nbd-mobile.css (plain #bd5728, read later in dashboard.html) wins over it, and a text box got 2.84:1 on the
    // default dark theme. The two boxes name the page's colour themselves, and only the colour: its width and offset stay the page's.
    const ringRule = rules.filter((r) => r.selectors.some((x) => /:focus/.test(x)));
    S.ok('the two boxes take the page\'s focus colour in a rule of their own (the global ring after it is plain orange, 2.84:1 on the default dark theme)',
      ringRule.length === 1 && same(ringRule[0].selectors.slice().sort(), ['.rq-sec .rq-days:focus-visible', '.rq-sec .rq-text:focus-visible']) && same(Object.keys(ringRule[0].decls), ['outline-color']) && /^var\(--ui-focus,\s*#fff\)$/.test(ringRule[0].decls['outline-color']),
      show(ringRule.map((r) => [r.selectors, r.decls])));
    S.ok('...--ui-focus is the page\'s own token, and nothing later than ui-primitives.css in the dashboard redefines it',
      /--ui-focus:\s*color-mix\(/.test(K.read('docs/pro/css/ui-primitives.css')) && /ui-primitives\.css/.test(K.read('docs/pro/dashboard.html')) && !/--ui-focus\s*:/.test(K.read('docs/assets/css/nbd-mobile.css')));
    const btn = decl('.cc-nrow.rq-row .cc-row-acts .btn');
    S.ok('a button that grows to fill its line keeps its label in the middle (the Call Center\'s .btn is inline-flex: text-align does not centre it)', btn['justify-content'] === 'center', show(btn));
    const due = decl('.rq-row .cc-next-due');
    S.ok('"23 days quiet" stays on one line beside the name', due['white-space'] === 'nowrap' && due.flex === 'none', show(due));
    const open = decl('.rq-kind[aria-expanded="true"]');
    S.ok('the draft that is open shows it: an orange border and bold, in text that clears 4.5:1', /--orange/.test(open['border-color'] || '') && open['font-weight'] === '700' && /^var\(--ui-accent-text/.test(open.color || ''), show(open));
    // Windows high-contrast mode replaces the border colour and the text colour that mark it, and every button is bold already.
    const openForced = decl('.rq-kind[aria-expanded="true"]', '(forced-colors: active)');
    S.ok('...and in forced-colors mode a thicker border still shows which one is open (colour and weight are not the cue there)', openForced['border-width'] === '3px', show(openForced));
    S.ok('...that rule is the only one in that mode', rules.filter((r) => r.media && /forced-colors/.test(String(r.media))).length === 1);
    // The view prints "No next steps right now" / "No one matches." when it lists no Next steps row. Under queue rows
    // that is false, so it is hidden when the section has rows, and only when the view lists none: the "Showing the
    // top 60 of N" line that sits in the same place when it lists some is true and stays.
    const HIDE = '.cc-list:not(:has([data-cc-nrow])) > .cc-empty:has(+ .rq-some)';
    S.ok('the view\'s "nothing here" sentence is hidden above queue rows, and only when the view lists no Next steps row', decl(HIDE).display === 'none', show(decl(HIDE)));
    const bare = rules.filter((r) => Object.keys(r.decls).some((k) => /#[0-9a-f]{3,8}\b/i.test(String(r.decls[k]).replace(/var\([^()]*(?:\([^()]*\)[^()]*)*\)/g, ''))));
    S.ok('colours come from the theme: no colour is written outside a var() fallback', bare.length === 0, show(bare.map((r) => r.selectors)));
    S.ok('every rule is scoped to this section\'s own classes', rules.every((r) => r.selectors.every((s) => /\.rq-/.test(s))), show(rules.filter((r) => !r.selectors.every((s) => /\.rq-/.test(s))).map((r) => r.selectors)));
  });

  S.done();
  process.exit(S.failed ? 1 : 0);
})().catch((e) => { console.log('  ✗ the suite crashed: ' + ((e && e.stack) || e)); console.log('\n' + S.passed + ' passed, ' + (S.failed + 1) + ' failed'); process.exit(1); });

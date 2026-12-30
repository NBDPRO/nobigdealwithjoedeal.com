/**
 * tests/buying-intent-strike-one-card-2026-12-10.test.js — the strike toast
 * storm: one customer, one card.
 *
 * Jo's iPhone field test (2026-12-10): six identical green "<Name> is viewing
 * your ... Call now" banners stacked down the screen. Root cause
 * (docs/pro/js/buying-intent-strike.js): the dedupe key was the ESTIMATE id (or
 * 'portal:<lead>' / 'lead:<lead>'), not the customer, so one homeowner visit
 * that left N fresh estimate views + a portal stamp + two notification docs
 * rendered N+ cards; the cap of 3 was per fire() call and scan()/scanNotifs()
 * each called it, so nothing bounded what was on screen; the "already struck"
 * set lived in sessionStorage only (wiped by an iOS home-screen cold start,
 * reset once its JSON hit the slice(0, 5000) cut, and absent when storage
 * throws); and X closed only the card that was tapped. On a phone the 420px
 * card also overflowed a 390px screen and its buttons were 21-30px tall.
 *
 * Behaviour, not regex: the REAL module runs in a vm with a fake document, a
 * fake clock, a window event bus and fake storage, and every assertion is about
 * what the rep sees (cards on screen) or what the module persists. The fake
 * elements have no querySelector / getAttribute / insertBefore / style.setProperty,
 * so a module that leans on them throws. The stylesheet is read as structured
 * rules (tests/lib/src-kit.js), never matched as text; real pixels (fits 360 /
 * 390 / 430, 44px targets, safe area) are checked in a real browser, not here.
 *
 * Zero deps. Run: node tests/buying-intent-strike-one-card-2026-12-10.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { read, exists, parseTags, cssRules, cssRule } = require('./lib/src-kit');

const MODULE = path.join(__dirname, '..', 'docs', 'pro', 'js', 'buying-intent-strike.js');
const MODULE_JS = fs.readFileSync(MODULE, 'utf8');
const api = require(MODULE);

let passed = 0, failed = 0;
const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' — ' + detail : '')); }
}
// A crash is a red assertion with the summary below it, not a bare stack trace.
process.on('uncaughtException', (e) => {
  failed++; fails.push('the suite crashed: ' + (e && e.message));
  console.log('  ✗ the suite crashed — ' + (e && e.stack));
  console.log(`\n${passed} passed, ${failed} failed`);
  console.log('FAILED:\n  - ' + fails.join('\n  - '));
  process.exit(1);
});

const NOW = 1_800_000_000_000;
const MIN = 60000;
const minsAgo = (m) => new Date(NOW - m * MIN).toISOString();
const ts = (ms) => ({ seconds: Math.floor(ms / 1000) });
const LEAD = { id: 'L1', firstName: 'Tess', lastName: 'Fixture', phone: '(513) 555-0142', stage: 'estimate sent' };
const est = (id, total, m, leadId) => ({ id, leadId: leadId || 'L1', total, viewedAt: minsAgo(m) });
const fvDoc = { id: 'fv_u1_L1', type: 'estimate_viewed', leadId: 'L1', estimateId: 'E9', customerName: 'Tess Fixture', customerPhone: '(513) 555-0142', estimateAmount: 18000, createdAt: ts(NOW - 20000) };
const autoDoc = { id: 'autoABC', type: 'estimate_viewed', leadId: 'L1', createdAt: ts(NOW - 25000) }; // recordEstimateView: no name, no estimateId
const withPortal = (lead, m) => Object.assign({}, lead, { lastPortalOpenAt: minsAgo(m) });
const STORE_KEY = 'nbd_bis_v2';

// ── a fake browser around the real module ─────────────────────────────────
// o: now, phone (the screen: true = 390x844 phone | false = 1280x800 desktop | 'landscape' = 844x390 phone |
//    'tablet' = 820x1180 | 'throw' | undefined = no matchMedia at all),
//    ls / session ('ok' | 'throw' | 'readonly' = reads work, writes throw | 'none'), localInit, hidden,
//    modal (false = no window.openCardDetailModal), nbdModal (true = window.nbdModal.anyOpen(), 'throw' = it throws),
//    palette (true = a #cmdPalette element), leads, estimates, notifications.
function makeWorld(o) {
  o = o || {};
  let nowMs = o.now || NOW;
  const timers = []; let tid = 0;
  const winL = {}, docL = {}, byId = new Map(), created = [], seen = new Set();
  const strikes = []; // the text of every card the moment it first reaches the stack
  const opened = [], toasts = [];
  const hasCls = (e, c) => e.className.split(/\s+/).includes(c);
  function el(tag) {
    const e = {
      tagName: String(tag).toUpperCase(), style: {}, dataset: {}, children: [], parentNode: null, className: '',
      textContent: '', innerHTML: '', type: '', _attrs: {}, _listeners: {}, _id: '',
      get id() { return this._id; },
      set id(v) { this._id = v; byId.set(v, this); },
      appendChild(c) { c.parentNode = this; this.children.push(c); return c; },
      removeChild(c) { this.children = this.children.filter((x) => x !== c); c.parentNode = null; return c; },
      remove() { if (this.parentNode) this.parentNode.removeChild(this); },
      addEventListener(ev, fn) { (this._listeners[ev] = this._listeners[ev] || []).push(fn); },
      setAttribute(k, v) { this._attrs[k] = String(v); },
      click() { (this._listeners.click || []).slice().forEach((fn) => fn({ target: this, preventDefault() {}, stopPropagation() {} })); sync(); },
      classList: { add: (c) => { if (!hasCls(e, c)) e.className = (e.className + ' ' + c).trim(); }, contains: (c) => hasCls(e, c), remove: (c) => { e.className = e.className.split(/\s+/).filter((x) => x && x !== c).join(' '); } },
    };
    created.push(e);
    return e;
  }
  const document = {
    readyState: 'complete', hidden: !!o.hidden, body: el('body'), head: el('head'), documentElement: { style: {} },
    createElement: el, getElementById: (id) => byId.get(id) || null,
    addEventListener(ev, fn) { (docL[ev] = docL[ev] || []).push(fn); },
  };
  const store = (mode, seed) => {
    const m = new Map(Object.entries(seed || {}));
    return { _m: m, getItem(k) { if (mode === 'throw') throw new Error('SecurityError'); return m.has(k) ? m.get(k) : null; }, setItem(k, v) { if (mode === 'throw' || mode === 'readonly') throw new Error('QuotaExceededError'); m.set(k, String(v)); }, removeItem(k) { m.delete(k); } };
  };
  const local = store(o.ls, o.localInit);
  const session = store(o.session, o.sessionInit);
  const ui = { modal: false }; // is a modal (what window.nbdModal.anyOpen() reports) up?
  const win = {
    _leads: o.leads || [], _notifications: o.notifications || [], location: { href: '/pro/dashboard.html' },
    addEventListener(ev, fn) { (winL[ev] = winL[ev] || []).push(fn); },
    showToast: (...a) => toasts.push(a),
  };
  let estimates = o.estimates || [];
  Object.defineProperty(win, '_estimates', { get() { w.reads++; return estimates; }, set(v) { estimates = v; }, enumerable: true });
  if (o.modal !== false) win.openCardDetailModal = (id) => { opened.push(id); ui.modal = true; }; // the real one opens #cardDetailModal at once
  if (o.nbdModal) win.nbdModal = { anyOpen() { if (o.nbdModal === 'throw') throw new Error('anyOpen'); return ui.modal; } };
  const palette = o.palette ? { style: { display: 'none' } } : null; // the command palette is "open" when its inline display is flex
  if (palette) byId.set('cmdPalette', palette);
  const SCREENS = { true: [390, 844], false: [1280, 800], landscape: [844, 390], tablet: [820, 1180] };
  if (o.phone != null) win.matchMedia = (q) => {
    if (o.phone === 'throw') throw new Error('matchMedia');
    const [vw, vh] = SCREENS[String(o.phone)];
    // A media query LIST matches when any one of its comma-separated queries does.
    return { matches: String(q).split(',').some((c) => { const m = /\(\s*max-(width|height)\s*:\s*(\d+)px\s*\)/.exec(c); return !!m && (m[1] === 'width' ? vw : vh) <= +m[2]; }) };
  };
  class FakeDate extends Date { constructor(...a) { if (a.length === 0) super(nowMs); else super(...a); } static now() { return nowMs; } }
  const ctx = {
    window: win, document, Date: FakeDate, console: { log() {}, warn() {}, error() {} },
    setTimeout(fn, ms) { const id = ++tid; timers.push({ at: nowMs + (ms || 0), fn, id }); return id; },
    clearTimeout(id) { const i = timers.findIndex((t) => t.id === id); if (i >= 0) timers.splice(i, 1); },
  };
  if (o.ls !== 'none') ctx.localStorage = local;
  if (o.session !== 'none') ctx.sessionStorage = session;
  vm.createContext(ctx);
  vm.runInContext(MODULE_JS, ctx, { filename: 'buying-intent-strike.js' });
  function sync() {
    const s = byId.get('nbd-buying-intent-stack');
    if (!s) return;
    for (const c of s.children) if (!seen.has(c)) { seen.add(c); strikes.push(textOf(c)); }
  }
  function advance(ms) {
    const end = nowMs + ms;
    for (;;) {
      timers.sort((a, b) => a.at - b.at || a.id - b.id);
      const t = timers[0];
      if (!t || t.at > end) break;
      timers.shift(); nowMs = Math.max(nowMs, t.at); t.fn(); sync();
    }
    nowMs = end;
  }
  const w = {
    win, local, session, created, opened, toasts, strikes, reads: 0, advance, now: () => nowMs, body: document.body,
    fire(ev) { (winL[ev] || []).slice().forEach((fn) => fn({ type: ev })); sync(); },
    fireDoc(ev) { (docL[ev] || []).slice().forEach((fn) => fn({ type: ev })); sync(); },
    cycle(ev) { w.fire(ev || 'focus'); advance(450); },
    scan() { win.BuyingIntentStrike.scan(); sync(); },
    hide(v) { document.hidden = !!v; },
    stack() { return byId.get('nbd-buying-intent-stack') || null; },
    cards() { const s = w.stack(); return s ? s.children.slice() : []; },
    persisted() { try { return JSON.parse(local._m.get(STORE_KEY)); } catch (_) { return null; } },
    setModal(v) { ui.modal = !!v; },
    setPalette(v) { palette.style.display = v ? 'flex' : 'none'; },
    // What a plain {} inherits inside the module's own realm: ',,,' unless something wrote onto Object.prototype.
    proto() { return vm.runInContext('[({}).phone, ({}).amount, ({}).source, ({}).name].join()', ctx); },
  };
  return w;
}
// What the rep reads on a card, however the module builds it (text nodes, or escaped markup).
function textOf(n) {
  let s = '';
  (function walk(e) {
    if (e.textContent) s += ' ' + e.textContent;
    if (e.innerHTML) s += ' ' + e.innerHTML.replace(/<[^>]*>/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
    (e.children || []).forEach(walk);
  })(n);
  return s.replace(/\s+/g, ' ').trim();
}
function findAll(n, pred, out) {
  out = out || [];
  if (pred(n)) out.push(n);
  (n.children || []).forEach((c) => findAll(c, pred, out));
  return out;
}
// The three buttons of one card, by what they say.
function btns(card) {
  const all = findAll(card, (e) => e.tagName === 'BUTTON');
  const by = (t) => all.find((b) => b.textContent === t);
  return { all, call: by('📞 Call'), view: by('View'), x: by('✕') };
}
// Tap one of a card's buttons ('call' | 'view' | 'x'). False when there is no such card or button: a red assertion, never a crash.
const press = (card, which) => { const b = card ? btns(card)[which] : null; if (b) b.click(); return !!b; };
const titles = (w) => w.cards().map(textOf);
const dismiss = (w) => { press(w.cards()[0], 'x'); w.advance(300); };
const showsOne = (w, text) => w.cards().length === 1 && textOf(w.cards()[0]).includes(text);

// ── 1. what stays exactly as it was ──────────────────────────────────────
console.log('\n1. the public surface and the pure outputs are unchanged');
{
  const w = makeWorld({ phone: true, leads: [LEAD] });
  const B = w.win.BuyingIntentStrike;
  ok('window.BuyingIntentStrike carries detectFreshViews, pickFreshViewNotifs, FRESH_WINDOW_MS, scan and scanNotifs',
    !!B && typeof B.detectFreshViews === 'function' && typeof B.pickFreshViewNotifs === 'function' && B.FRESH_WINDOW_MS === 6 * 60 * MIN
    && typeof B.scan === 'function' && typeof B.scanNotifs === 'function');
  ok('detectFreshViews: an estimate view comes back with the same keys and values',
    JSON.stringify(api.detectFreshViews([est('E1', 18000, 1)], [LEAD], NOW))
    === JSON.stringify([{ estId: 'E1', leadId: 'L1', name: 'Tess Fixture', phone: '(513) 555-0142', amount: 18000, viewedAtMs: NOW - MIN, source: 'estimate' }]));
  ok('detectFreshViews: a portal open comes back with the same keys and values',
    JSON.stringify(api.detectFreshViews([], [withPortal(LEAD, 2)], NOW))
    === JSON.stringify([{ estId: 'portal:L1', leadId: 'L1', name: 'Tess Fixture', phone: '(513) 555-0142', amount: 0, viewedAtMs: NOW - 2 * MIN, source: 'portal' }]));
  ok('pickFreshViewNotifs: the fv_ doc and the auto-id doc come back with the same keys and values, and what was opened',
    JSON.stringify(api.pickFreshViewNotifs([fvDoc, autoDoc], NOW))
    === JSON.stringify([
      { estId: 'E9', leadId: 'L1', name: 'Tess Fixture', phone: '(513) 555-0142', amount: 18000, viewedAtMs: NOW - 20000, what: 'estimate' },
      { estId: 'lead:L1', leadId: 'L1', name: 'A customer', phone: '', amount: 0, viewedAtMs: NOW - 25000, what: 'portal' }]));
}

// ── 2. one customer, one card ────────────────────────────────────────────
console.log('\n2. one customer is one card, however many signals one visit leaves');
{
  const sixEst = [18000, 22000, 26000, 31000, 35000, 40000].map((t, i) => est('E' + (i + 1), t, i + 1));
  const w = makeWorld({ phone: true, ls: 'ok', leads: [LEAD], estimates: sixEst });
  w.fireDoc('DOMContentLoaded'); w.advance(3100);
  ok('six fresh-viewed estimates of ONE lead: one card on the cold-start scan', w.cards().length === 1, String(w.cards().length));
  w.cycle('focus'); w.cycle('nbd:data-refreshed');
  ok('…and still one after a refocus and a data refresh', w.cards().length === 1, String(w.cards().length));
  ok('…naming the customer and the newest estimate', showsOne(w, 'Tess Fixture is viewing your $18K estimate'), titles(w).join(' | '));

  for (const phone of [true, false]) {
    const p = makeWorld({ phone, ls: 'ok', leads: [withPortal(LEAD, 0.5)], notifications: [fvDoc, autoDoc] });
    p.cycle('nbd:notifs-updated');
    ok('one portal open (lastPortalOpenAt + fv_ doc + auto-id doc) is one card on a ' + (phone ? 'phone' : 'wide screen'), p.cards().length === 1, titles(p).join(' | '));
  }
  const all = makeWorld({ phone: false, ls: 'ok', leads: [withPortal(LEAD, 0.5)], estimates: sixEst, notifications: [fvDoc, autoDoc] });
  all.cycle('focus'); all.cycle('nbd:notifs-updated');
  ok('the whole storm for one customer (6 estimates + portal stamp + 2 notifications) is one card even with room for two', all.cards().length === 1, titles(all).join(' | '));
}

console.log('\n3. how several signals fold into that one card');
{
  const card = (o) => { const w = makeWorld(Object.assign({ phone: true, ls: 'ok', leads: [LEAD] }, o)); w.cycle('focus'); return w; };
  const a = card({ estimates: [est('E1', 18000, 2)], notifications: [autoDoc] });
  ok('the name is the first real one, not the nameless notification that is newest', showsOne(a, 'Tess Fixture is viewing your $18K estimate'), titles(a).join(' | '));
  // The alert docs the server writes (estimate-view-alert.js, doc-link-ping.js) carry no name, and no phone: the lead the rep already has loaded does.
  const b = card({ notifications: [autoDoc] });
  ok('a nameless notification for a lead in the cache names the customer from the lead, and says "portal" (it names no estimate)', showsOne(b, 'Tess Fixture is viewing your portal'), titles(b).join(' | '));
  press(b.cards()[0], 'call');
  ok('…and Call dials that lead (the alert doc has no phone, the lead does), with no "no phone" toast', b.win.location.href === 'tel:5135550142' && b.toasts.length === 0, b.win.location.href + ' ' + JSON.stringify(b.toasts));
  const b2 = card({ leads: [Object.assign({}, LEAD, { phone: '' })], notifications: [autoDoc] });
  press(b2.cards()[0], 'call');
  ok('…and a lead with no phone either still says so (toast), it does not dial nothing', b2.win.location.href === '/pro/dashboard.html' && b2.toasts.length === 1, b2.win.location.href + ' ' + JSON.stringify(b2.toasts));
  const own = card({ leads: [Object.assign({}, LEAD, { phone: '(513) 555-0199' })], notifications: [Object.assign({}, fvDoc, { customerName: 'Pat Notifier', customerPhone: '(513) 555-0111' })] });
  const ownTitle = titles(own).join(' | ');
  press(own.cards()[0], 'call');
  ok('a name and a phone the notification itself carries are never overwritten by the lead cache', ownTitle.includes('Pat Notifier is viewing your $18K estimate') && own.win.location.href === 'tel:5135550111', ownTitle + ' ' + own.win.location.href);
  const gap1 = card({ leads: [Object.assign({}, LEAD, { phone: '(513) 555-0199' })], notifications: [Object.assign({}, fvDoc, { customerName: 'Pat Notifier', customerPhone: null })] });
  const gap1Title = titles(gap1).join(' | ');
  press(gap1.cards()[0], 'call');
  ok('…the lead only fills the gap: a named notification with no phone keeps its name and dials the lead\'s phone', gap1Title.includes('Pat Notifier is viewing') && gap1.win.location.href === 'tel:5135550199', gap1Title + ' ' + gap1.win.location.href);
  const gap2 = card({ notifications: [Object.assign({}, autoDoc, { customerPhone: '(513) 555-0111' })] });
  const gap2Title = titles(gap2).join(' | ');
  press(gap2.cards()[0], 'call');
  ok('…and a notification that has a phone but no name still learns the name, and keeps its own phone', gap2Title.includes('Tess Fixture is viewing your portal') && gap2.win.location.href === 'tel:5135550111', gap2Title + ' ' + gap2.win.location.href);
  const nameless = { id: 'L1', phone: '', stage: 'estimate sent' }; // no name and no address: the lead itself is just "Customer"
  const gen = card({ leads: [nameless], estimates: [est('E1', 18000, 1)], notifications: [Object.assign({}, fvDoc, { customerName: 'Pat Notifier', createdAt: ts(NOW - 5 * MIN) })] });
  ok('a "Customer" (a lead with no name) is replaced by the real name an older signal carries', showsOne(gen, 'Pat Notifier is viewing your $18K estimate'), titles(gen).join(' | '));

  // The lead is not in the cache yet (a lead made on another device, or the boot scan runs before the leads load).
  const late = () => { const w = card({ leads: [], notifications: [autoDoc] }); return { w, el: w.cards()[0] }; };
  const l1 = late();
  ok('a nameless notification for a lead the cache does not hold yet says "A customer is viewing your portal"', showsOne(l1.w, 'A customer is viewing your portal'), titles(l1.w).join(' | '));
  l1.w.advance(30000); l1.w.win._leads = [LEAD]; l1.w.cycle('nbd:data-refreshed');
  ok('…and when the lead reaches the cache the SAME card learns the name (no second card)', l1.w.cards().length === 1 && l1.w.cards()[0] === l1.el && textOf(l1.el).includes('Tess Fixture is viewing your portal'), titles(l1.w).join(' | '));
  const l1b = btns(l1.el);
  ok('…and the names a screen reader announces follow ("Call Tess Fixture", "Open Tess Fixture")', l1b.call._attrs['aria-label'] === 'Call Tess Fixture' && l1b.view._attrs['aria-label'] === 'Open Tess Fixture', l1b.call._attrs['aria-label'] + ' | ' + l1b.view._attrs['aria-label']);
  l1.w.advance(20000);
  ok('…and learning a name does not restart the 45 s retire (the card was shown 50 s ago)', l1.w.cards().length === 0, String(l1.w.cards().length));
  const l2 = late();
  l2.w.win._leads = [LEAD]; l2.w.cycle('nbd:data-refreshed');
  press(l2.w.cards()[0], 'call');
  ok('…and Call dials the phone it has just learned', l2.w.win.location.href === 'tel:5135550142' && l2.w.toasts.length === 0, l2.w.win.location.href + ' ' + JSON.stringify(l2.w.toasts));
  const l3 = late();
  l3.w.win._leads = []; l3.w.win._notifications = [autoDoc]; l3.w.cycle('nbd:data-refreshed');
  ok('…and with nothing new to learn the card is left alone (no repaint, no second card)', l3.w.cards().length === 1 && l3.w.cards()[0] === l3.el && textOf(l3.el).includes('A customer is viewing your portal'), titles(l3.w).join(' | '));
  const c = card({ leads: [withPortal(LEAD, 3)], notifications: [Object.assign({}, fvDoc, { estimateId: 'E9' })] });
  ok('a notification that names a real estimate makes it an estimate card, even beside a portal stamp', showsOne(c, 'Tess Fixture is viewing your $18K estimate'), titles(c).join(' | '));
  const d = card({ leads: [withPortal(LEAD, 3)] });
  ok('a portal stamp alone is a "portal" card', showsOne(d, 'Tess Fixture is viewing your portal'), titles(d).join(' | '));
  const e = card({ estimates: [est('E1', 0, 1), est('E2', 22000, 3)] });
  ok('the amount is the first one above zero, newest first ($0 estimate, then $22K)', showsOne(e, 'Tess Fixture is viewing your $22K estimate'), titles(e).join(' | '));
  const f = card({ estimates: [est('E1', 18000, 1), est('E2', 22000, 3)] });
  ok('…and the newest estimate\'s amount wins when both have one', showsOne(f, 'is viewing your $18K estimate'), titles(f).join(' | '));
  const g = card({ estimates: [est('E1', 18000, 12)], notifications: [fvDoc] });
  ok('the sub line follows the NEWEST view (20 s ago), not the oldest (12 min)', textOf(g.cards()[0]).includes('Call now — they\'re on the page'), titles(g).join(' | '));
  const h = card({ leads: [Object.assign({}, LEAD, { phone: '' })], estimates: [est('E1', 18000, 1)], notifications: [fvDoc] });
  press(h.cards()[0], 'call');
  ok('Call dials the first phone that exists (the lead has none, the notification does)', h.win.location.href === 'tel:5135550142', h.win.location.href);
  const i = card({ leads: [Object.assign({}, LEAD, { phone: '(513) 555-0100' })], notifications: [fvDoc] });
  press(i.cards()[0], 'call');
  ok('…and newest first when both have one (the notification, 20 s ago)', i.win.location.href === 'tel:5135550142', i.win.location.href);
  const j = card({ leads: [Object.assign({}, LEAD, { phone: '(513) 555-0100' })], estimates: [est('E1', 18000, 1)], notifications: [autoDoc] });
  press(j.cards()[0], 'call');
  ok('…and skips a newer signal that has no phone (the auto-id notification)', j.win.location.href === 'tel:5135550100', j.win.location.href);
}

// ── 4. the cap and the queue ─────────────────────────────────────────────
console.log('\n4. the cap holds, the others wait, a closing card hands over its slot');
{
  const leads = [
    { id: 'A', firstName: 'Ann', phone: '1', stage: 'estimate sent', lastPortalOpenAt: minsAgo(1) },
    { id: 'B', firstName: 'Bob', phone: '2', stage: 'estimate sent', lastPortalOpenAt: minsAgo(2) },
    { id: 'C', firstName: 'Cy', phone: '3', stage: 'estimate sent', lastPortalOpenAt: minsAgo(3) },
  ];
  const fresh = () => leads.map((l) => Object.assign({}, l));
  const ph = makeWorld({ phone: true, ls: 'ok', leads: fresh() });
  ph.cycle('focus'); ph.cycle('focus');
  ok('phone: three customers waiting show ONE card, the newest view', showsOne(ph, 'Ann is viewing your portal'), titles(ph).join(' | '));
  ok('…and nothing is recorded for the two that wait', Object.keys(ph.persisted() || {}).join() === 'A', JSON.stringify(ph.persisted()));
  const closing = ph.cards()[0];
  press(closing, 'x');
  ph.advance(50); ph.scan();
  ok('…a data refresh that lands while the first card is still fading does not put a second one beside it (it keeps its slot until it is gone)', ph.cards().length === 1 && ph.cards()[0] === closing, String(ph.cards().length));
  ph.advance(300);
  ok('…then the next customer takes the slot, newest view first', showsOne(ph, 'Bob is viewing your portal'), titles(ph).join(' | '));
  dismiss(ph);
  ok('…then the last one', showsOne(ph, 'Cy is viewing your portal'), titles(ph).join(' | '));
  dismiss(ph);
  ph.cycle('focus'); ph.cycle('nbd:data-refreshed');
  ok('…and once all three are dismissed nothing comes back', ph.cards().length === 0, String(ph.cards().length));

  const retire = makeWorld({ phone: true, ls: 'ok', leads: fresh() });
  retire.cycle('focus');
  retire.advance(46000);
  ok('a card nobody touched retires after 45 s and the next customer strikes with no refresh or refocus', showsOne(retire, 'Bob is viewing your portal'), titles(retire).join(' | '));

  const wide = makeWorld({ phone: false, ls: 'ok', leads: fresh() });
  wide.cycle('focus'); wide.cycle('focus');
  ok('wide screen: two cards, not three', wide.cards().length === 2, String(wide.cards().length));
  dismiss(wide);
  ok('…and a closed one is replaced by the one waiting (still two)', wide.cards().length === 2 && titles(wide).some((t) => t.includes('Cy is')), titles(wide).join(' | '));
  const land = makeWorld({ phone: 'landscape', ls: 'ok', leads: fresh() });
  land.cycle('focus'); land.cycle('focus');
  ok('a phone held sideways (844x390: wide, but only 390px tall) shows ONE card, not two', land.cards().length === 1, String(land.cards().length));
  const tab = makeWorld({ phone: 'tablet', ls: 'ok', leads: fresh() });
  tab.cycle('focus'); tab.cycle('focus');
  ok('a tablet (820x1180) has room for two', tab.cards().length === 2, String(tab.cards().length));
  const noMq = makeWorld({ ls: 'ok', leads: fresh() });
  noMq.cycle('focus');
  ok('no matchMedia at all: still a sane cap (two) and no crash', noMq.cards().length === 2, String(noMq.cards().length));
  const badMq = makeWorld({ phone: 'throw', ls: 'ok', leads: fresh() });
  badMq.cycle('focus');
  ok('a matchMedia that throws is survived (two cards)', badMq.cards().length === 2, String(badMq.cards().length));

  const stormy = [], ests = [];
  for (let i = 1; i <= 8; i++) { stormy.push({ id: 'X' + i, firstName: 'Cust' + i, phone: '5135550100', stage: 'inspected' }); ests.push(est('EX' + i, 10000 * i, i, 'X' + i)); }
  const notifs = [0, 1, 2].map((i) => ({ id: 'fv_u_N' + i, type: 'estimate_viewed', leadId: 'N' + i, estimateId: 'EN' + i, customerName: 'Notif' + i, createdAt: ts(NOW - 1000 * (i + 1)) }));
  for (const phone of [true, false]) {
    const g = makeWorld({ phone, ls: 'ok', leads: stormy, estimates: ests, notifications: notifs });
    let most = 0;
    for (let i = 0; i < 4; i++) { g.cycle('focus'); g.cycle('nbd:notifs-updated'); most = Math.max(most, g.cards().length); }
    ok('eleven customers over eight refresh cycles put exactly ' + (phone ? 'one card' : 'two cards') + ' on a ' + (phone ? 'phone' : 'wide screen') + ', never more', most === (phone ? 1 : 2), String(most));
  }
}

// ── 4b. an overlay is up: nothing parks behind it ────────────────────────
console.log('\n4b. a card never parks behind a modal or the command palette (both sit above it)');
{
  const fresh = () => [
    { id: 'A', firstName: 'Ann', phone: '1', stage: 'estimate sent', lastPortalOpenAt: minsAgo(1) },
    { id: 'B', firstName: 'Bob', phone: '2', stage: 'estimate sent', lastPortalOpenAt: minsAgo(2) },
  ];
  const world = (o) => makeWorld(Object.assign({ phone: true, ls: 'ok', nbdModal: true, palette: true, leads: fresh() }, o));
  for (const [what, set] of [['the command palette', (w, v) => w.setPalette(v)], ['a modal', (w, v) => w.setModal(v)]]) {
    const w = world();
    set(w, true);
    w.cycle('focus'); w.cycle('nbd:data-refreshed');
    ok('while ' + what + ' is open a fresh view waits: no card, and nothing recorded as struck', w.cards().length === 0 && w.persisted() === null, w.cards().length + ' cards, ' + JSON.stringify(w.persisted()));
    w.advance(120000);
    ok('…however long it stays open (a card shown now would burn its 45 s unseen behind it)', w.cards().length === 0 && w.strikes.length === 0, String(w.cards().length));
    set(w, false); w.advance(2500);
    ok('…and it strikes by itself shortly after ' + what + ' closes, with no refocus', showsOne(w, 'Ann is viewing your portal'), titles(w).join(' | '));
  }
  const v = world();
  v.cycle('focus');
  ok('control: with nothing open the newest customer strikes first', showsOne(v, 'Ann is viewing your portal'), titles(v).join(' | '));
  press(v.cards()[0], 'view'); v.advance(300);
  ok('View opens the lead, and the next customer does not pop up over the modal it just opened', v.opened.join() === 'A' && v.cards().length === 0, v.opened.join() + ' / ' + titles(v).join(' | '));
  v.advance(60000);
  ok('…not a minute later either', v.cards().length === 0, titles(v).join(' | '));
  v.setModal(false); v.advance(2500);
  ok('…the next customer takes the slot once the modal is closed', showsOne(v, 'Bob is viewing your portal'), titles(v).join(' | '));
  const k = world();
  k.cycle('focus'); k.setPalette(true); k.advance(46000);
  ok('a card already up when the palette opens retires on its own 45 s clock, and the customer waiting behind it stays held', k.cards().length === 0, titles(k).join(' | '));
  k.setPalette(false); k.advance(2500);
  ok('…until the palette closes', showsOne(k, 'Bob is viewing your portal'), titles(k).join(' | '));
  const t = world({ nbdModal: 'throw' });
  t.cycle('focus');
  ok('a window.nbdModal.anyOpen() that throws never blocks a strike', showsOne(t, 'Ann is viewing your portal'), titles(t).join(' | '));
}

// ── 5. nothing re-fires: persisted memory ────────────────────────────────
console.log('\n5. nothing re-fires: blocked storage, cold start, 300 customers, garbage, cooldown');
{
  const data = { phone: true, leads: [LEAD], estimates: [est('E1', 18000, 1)], notifications: [Object.assign({}, fvDoc, { estimateId: 'E1' })] };
  const blocked = makeWorld(Object.assign({ session: 'throw', ls: 'throw' }, data));
  blocked.cycle('focus'); blocked.cycle('focus'); blocked.cycle('focus');
  ok('storage that throws (iOS "Block All Cookies"): three refocuses leave ONE card', blocked.cards().length === 1, String(blocked.cards().length));
  blocked.advance(46000); blocked.cycle('focus');
  ok('…and the retired card does not come back on the next refocus', blocked.cards().length === 0 && blocked.strikes.length === 1, blocked.cards().length + ' on screen / ' + blocked.strikes.length + ' strikes');
  const nols = makeWorld(Object.assign({ session: 'none', ls: 'none' }, data));
  nols.cycle('focus'); nols.cycle('focus');
  ok('no storage object at all: one card, once', nols.cards().length === 1 && nols.strikes.length === 1, nols.strikes.length + ' strikes');

  const cold = { phone: true, ls: 'ok', leads: [LEAD], estimates: [est('E1', 18000, 90), est('E2', 22000, 100)], notifications: [fvDoc] };
  const first = makeWorld(cold);
  first.fireDoc('DOMContentLoaded'); first.advance(3100);
  ok('cold start inside the 6 h window strikes once', first.cards().length === 1, String(first.cards().length));
  first.advance(46000);
  const second = makeWorld(Object.assign({}, cold, { now: NOW + 5 * MIN, localInit: Object.fromEntries(first.local._m) }));
  second.fireDoc('DOMContentLoaded'); second.advance(3100);
  ok('an iOS home-screen cold start (sessionStorage gone, localStorage kept) does not re-strike the same views', second.cards().length === 0, String(second.cards().length));

  const one = makeWorld({ phone: true, ls: 'ok', leads: [LEAD], estimates: [est('E1', 18000, 1)] });
  one.scan();
  const two = makeWorld({ phone: true, ls: 'ok', leads: [LEAD], estimates: [est('E1', 18000, 1)], localInit: Object.fromEntries(one.local._m) });
  two.scan();
  ok('the strike is recorded the moment the card shows: a second tab scanning right after sees it', one.cards().length === 1 && two.cards().length === 0, one.cards().length + ' / ' + two.cards().length);
  const rec = one.persisted() && one.persisted().L1;
  ok('…as { leadId: [strikeAtMs, coveredViewedAtMs] } under nbd_bis_v2', Array.isArray(rec) && rec.length === 2 && Math.abs(rec[0] - NOW) < 5000 && rec[1] === NOW - MIN, JSON.stringify(one.persisted()));

  const leads = [], ests = [];
  for (let i = 0; i < 300; i++) { leads.push({ id: 'LD' + i, firstName: 'C' + i, phone: '5135550100', stage: 'inspected' }); ests.push({ id: 'AbCdEfGhIjKlMnOpQr' + i, leadId: 'LD' + i, total: 1000 + i, viewedAt: minsAgo(1 + i * 0.01) }); }
  const big = makeWorld({ phone: true, ls: 'ok', leads, estimates: ests });
  for (let g = 0; g < 900 && big.strikes.length < 300; g++) { big.cycle('focus'); big.advance(46000); } // a refocus, then the card retires and the next customer takes over
  const names = () => big.strikes.map((t) => (/\bC(\d+) is viewing/.exec(t) || [])[1]);
  ok('300 distinct customers (past the old 5000-character cut) each strike exactly once', names().length === 300 && new Set(names()).size === 300, names().length + ' strikes / ' + new Set(names()).size + ' distinct');
  big.advance(46000); big.cycle('focus'); big.advance(46000); big.cycle('focus');
  ok('…and none strikes again afterwards', big.strikes.length === 300, String(big.strikes.length));
  ok('…with every one of the 300 still remembered (no truncation)', Object.keys(big.persisted() || {}).length === 300, String(Object.keys(big.persisted() || {}).length));

  const garbage = ['null', '[]', '5', '"x"', 'true', '', 'not json{', '{"L1":null}', '{"L1":"x"}', '{"L1":5}', '{"L1":[]}', '{"L1":[null,null]}', '{"L1":[1e999,1e999]}', '{"L1":["a","b"]}', '[[1,2],[3,4]]'];
  const survived = garbage.filter((g) => {
    try {
      const w = makeWorld({ phone: true, ls: 'ok', leads: [LEAD], estimates: [est('E1', 18000, 1)], localInit: { [STORE_KEY]: g } });
      w.cycle('focus');
      return w.cards().length === 1;
    } catch (_) { return false; }
  });
  ok('garbage in storage (null, arrays, numbers, non-finite, malformed JSON) is ignored: the strike still shows, nothing throws', survived.length === garbage.length, 'failed on: ' + garbage.filter((g) => !survived.includes(g)).join(' , '));
  const mixed = makeWorld({ phone: true, ls: 'ok', leads: [LEAD, { id: 'L2', firstName: 'Bob', phone: '2', stage: 'estimate sent' }], estimates: [est('E1', 18000, 1), est('E2', 5000, 2, 'L2')],
    localInit: { [STORE_KEY]: JSON.stringify({ L1: [NOW - 5 * MIN, NOW - MIN], L2: 'x' }) } });
  mixed.cycle('focus');
  ok('…one bad record does not wipe the good ones (L1 stays quiet, L2 strikes)', showsOne(mixed, 'Bob is viewing your $5K estimate'), titles(mixed).join(' | '));

  const H = 60 * MIN;
  const old = makeWorld({ phone: true, ls: 'ok', leads: [LEAD], estimates: [est('E1', 18000, 1)],
    localInit: { [STORE_KEY]: JSON.stringify({ OLD: [NOW - 7 * H, NOW - 7 * H], KEEP: [NOW - 5 * H, NOW - 5 * H], PAST6: [NOW - 6.2 * H, NOW - 6.2 * H] }) } });
  old.cycle('focus');
  const kept = Object.keys(old.persisted() || {}).sort().join();
  ok('records older than the fresh window plus the cooldown (6 h 30 min) are pruned; newer ones are kept, even one just past 6 h that can still suppress a view', kept === 'KEEP,L1,PAST6', kept);
  const pastSix = makeWorld({ phone: true, ls: 'ok', leads: [LEAD, { id: 'L2', firstName: 'Bob', phone: '2', stage: 'estimate sent' }], estimates: [est('E1', 18000, 1), { id: 'E2', leadId: 'L2', total: 5000, viewedAt: new Date(NOW - 5.8 * H).toISOString() }],
    localInit: { [STORE_KEY]: JSON.stringify({ L2: [NOW - 6.2 * H, NOW - 6.3 * H] }) } });
  pastSix.cycle('focus'); dismiss(pastSix); pastSix.cycle('focus');
  ok('…so a customer struck 6.2 h ago is still quiet for a 5.8 h-old view after another customer\'s strike wrote the store', pastSix.strikes.length === 1 && pastSix.cards().length === 0, pastSix.strikes.join(' | ') + ' / ' + pastSix.cards().length);

  const rule = (seed, viewMinsAgo) => {
    const w = makeWorld({ phone: true, ls: 'ok', leads: [LEAD], estimates: [est('E1', 18000, viewMinsAgo)], localInit: { [STORE_KEY]: JSON.stringify(seed) } });
    w.cycle('focus');
    return w.cards().length;
  };
  ok('a view the record already covers never strikes again', rule({ L1: [NOW - 40 * MIN, NOW - MIN] }, 1) === 0);
  ok('a NEWER view inside the 30 min cooldown is dropped (the server drops it too)', rule({ L1: [NOW - 10 * MIN, NOW - 11 * MIN] }, 1) === 0);
  ok('a view after the cooldown ended strikes', rule({ L1: [NOW - 40 * MIN, NOW - 41 * MIN] }, 1) === 1);
  ok('…but a view that happened INSIDE the cooldown stays quiet even after it ended', rule({ L1: [NOW - 40 * MIN, NOW - 41 * MIN] }, 25) === 0);
  ok('no record: strike', rule({}, 1) === 1);
  // A stamp from the future (the device clock was wrong when it was written and has been corrected since) is not a strike
  // that "has not happened yet": it must not silence the customer for as long as it stays ahead of the clock.
  ok('a record stamped a day in the FUTURE does not silence the customer: a view 40 min after the one it covered strikes', rule({ L1: [NOW + 24 * H, NOW - 41 * MIN] }, 1) === 1);
  ok('…while a view inside the 30 min after the view it covered is still dropped', rule({ L1: [NOW + 24 * H, NOW - 10 * MIN] }, 1) === 0);
  // A clock stepped BACK is not a clock that was ahead: the view the record covers is itself ahead of the clock. That record has to
  // stay exactly as it was written. If another customer's strike dated it by the wrong clock, the 6 h 30 min prune horizon (which
  // runs from the stamp) would delete it once the clock was right again, while its view was still fresh, and the view would strike twice.
  const BOB = { id: 'L2', firstName: 'Bob', phone: '2', stage: 'estimate sent' }, CY = { id: 'L3', firstName: 'Cy', phone: '3', stage: 'estimate sent' };
  const ahead = { L1: [NOW + 24 * H - 1000, NOW + 24 * H - MIN] };
  const wrongClock = makeWorld({ phone: true, ls: 'ok', leads: [LEAD, BOB], estimates: [est('E2', 5000, 1, 'L2')], localInit: { [STORE_KEY]: JSON.stringify(ahead) } });
  wrongClock.cycle('focus');
  const keptL1 = JSON.stringify((wrongClock.persisted() || {}).L1);
  ok('a record whose strike AND covered view are both ahead of the clock is written back exactly as it was when another customer strikes', showsOne(wrongClock, 'Bob is viewing your $5K estimate') && keptL1 === JSON.stringify(ahead.L1), keptL1);
  const back = makeWorld({ phone: true, ls: 'ok', leads: [LEAD, BOB, CY], estimates: [est('E1', 18000, 1)] });
  back.cycle('focus'); dismiss(back);                                                                                      // Tess strikes on the right clock
  back.advance(-24 * H);                                                                                                   // the date is set back a day
  back.win._estimates = [{ id: 'E2', leadId: 'L2', total: 5000, viewedAt: new Date(back.now() - MIN).toISOString() }];     // Bob is "viewing" by that clock
  back.cycle('focus'); dismiss(back);
  back.advance(24 * H + 5 * MIN);                                                                                          // the clock is right again
  back.win._estimates = [est('E1', 18000, 1), { id: 'E3', leadId: 'L3', total: 7000, viewedAt: new Date(back.now() - MIN).toISOString() }];
  back.cycle('focus'); dismiss(back);                                                                                      // Cy strikes: his write prunes whatever is old
  back.cycle('focus');
  const tessCards = back.strikes.filter((s) => s.includes('Tess Fixture')).length;
  ok('a clock set back a day and corrected again does not make a customer strike twice for the same view (Tess, Bob and Cy once each)', back.strikes.length === 3 && tessCards === 1, back.strikes.length + ' strikes, Tess ' + tessCards);
  // The same step-back with the card still ON SCREEN: the dismissal itself runs on the wrong clock. close() stamps Date.now(), a day EARLIER
  // than the view the record covers, and once the clock is right again another customer's write prunes it (a stamp older than 6 h 30 min)
  // while the view is still fresh. A record's stamp is never earlier than the view it covers.
  const up = makeWorld({ phone: true, ls: 'ok', leads: [LEAD, CY], estimates: [est('E1', 18000, 1)] });
  up.cycle('focus');                                                                                                       // Tess strikes and her card stays up
  up.advance(-24 * H);                                                                                                     // the date is set back a day while it is on screen
  press(up.cards()[0], 'x'); up.advance(300);                                                                              // …and she is dismissed by that clock
  const upRec = (up.persisted() || {}).L1;
  ok('a card dismissed while the date is a day behind is stamped no earlier than the view it covers', Array.isArray(upRec) && upRec[0] >= upRec[1], JSON.stringify(upRec));
  up.advance(24 * H + 5 * MIN);                                                                                            // the clock is right again
  up.win._estimates = [est('E1', 18000, 1), { id: 'E3', leadId: 'L3', total: 7000, viewedAt: new Date(up.now() - MIN).toISOString() }];
  up.cycle('focus'); dismiss(up);                                                                                          // Cy strikes: his write prunes whatever is old
  up.cycle('focus');
  const upTess = up.strikes.filter((s) => s.includes('Tess Fixture')).length;
  ok('…and once the clock is right again she does not strike a second time for the same view (Tess and Cy once each)', up.strikes.length === 2 && upTess === 1, up.strikes.length + ' strikes, Tess ' + upTess);
  // The edge of the future-stamp repair: two customers dismissed in the SAME millisecond share a stamp that is exactly "now". A stamp equal to
  // the clock is not ahead of it, so the second write must leave the first customer's record alone (repairing it would count its cooldown
  // from her 25 min old view and end it 25 min early).
  const twin = makeWorld({ phone: false, ls: 'ok', leads: [LEAD, BOB], estimates: [est('E1', 18000, 25), est('E2', 5000, 1, 'L2')] });
  twin.cycle('focus');
  const pair = twin.cards(), tessC = pair.find((c) => textOf(c).includes('Tess')), bobC = pair.find((c) => textOf(c).includes('Bob'));
  press(tessC, 'x'); press(bobC, 'x'); twin.advance(300);                                                                  // both dismissed in one millisecond
  twin.advance(10 * MIN);
  twin.win._estimates = [{ id: 'E1b', leadId: 'L1', total: 18000, viewedAt: new Date(twin.now() - MIN).toISOString() }];   // Tess is viewing again, inside her 30 min
  twin.cycle('focus');
  ok('two customers dismissed in the same millisecond: the first one\'s new view 10 min later is still inside her cooldown and stays quiet', pair.length === 2 && twin.strikes.length === 2 && twin.cards().length === 0, pair.length + ' cards, ' + twin.strikes.length + ' strikes, ' + twin.cards().length + ' on screen');

  // The cooldown mirrors the server's FRESH_VIEW_COOLDOWN_MS (30 min, functions/customer-audit.js): to the second.
  const S = NOW - 40 * MIN;
  const viewAt = (ms) => {
    const w = makeWorld({ phone: true, ls: 'ok', leads: [LEAD], estimates: [{ id: 'E1', leadId: 'L1', total: 18000, viewedAt: new Date(ms).toISOString() }], localInit: { [STORE_KEY]: JSON.stringify({ L1: [S, S - MIN] }) } });
    w.cycle('focus');
    return w.cards().length;
  };
  ok('a view one second short of 30 min after the last strike is dropped (not 20, not 29 min)', viewAt(S + 30 * MIN - 1000) === 0);
  ok('…and one exactly 30 min after it strikes (not 35)', viewAt(S + 30 * MIN) === 1);

  // Storage that reads but never writes: what this tab struck lives only in memory and must beat the older record on disk.
  const ro = makeWorld({ phone: true, ls: 'readonly', leads: [LEAD], estimates: [est('E1', 18000, 1)], localInit: { [STORE_KEY]: JSON.stringify({ L1: [NOW - 40 * MIN, NOW - 41 * MIN] }) } });
  ro.cycle('focus'); dismiss(ro); ro.cycle('focus'); ro.cycle('nbd:data-refreshed');
  ok('storage that cannot be written: the newer strike in memory beats the older one on disk, so a dismissed customer stays quiet', ro.strikes.length === 1 && ro.cards().length === 0, ro.strikes.length + ' strikes / ' + ro.cards().length + ' cards');
}

// ── 6. dismissing a customer closes the customer ─────────────────────────
console.log('\n6. X, Call, View and the auto-retire each close the customer, not one signal');
{
  const storm = () => makeWorld({ phone: true, ls: 'ok', leads: [withPortal(LEAD, 0.5)], estimates: [est('E1', 18000, 1), est('E2', 22000, 2), est('E3', 26000, 3)], notifications: [fvDoc, autoDoc] });
  const quiet = (w) => { w.cycle('focus'); w.cycle('nbd:notifs-updated'); w.cycle('nbd:data-refreshed'); w.advance(46000); w.cycle('focus'); return w.cards().length === 0; };
  const x = storm(); x.cycle('focus');
  press(x.cards()[0], 'x'); x.advance(300);
  ok('tapping X removes the card', x.cards().length === 0, String(x.cards().length));
  ok('…and none of that customer\'s other signals (estimates, portal stamp, notifications) bring a card back', quiet(x), String(x.cards().length));
  const fadeW = storm(); fadeW.cycle('focus');
  const fading = fadeW.cards()[0];
  press(fading, 'x');
  ok('a dismissed card fades before it goes: it carries nbd-bis-out while it still sits in the stack', fadeW.cards().length === 1 && fading.className.split(/\s+/).includes('nbd-bis-out'), fading.className);
  fadeW.advance(300);
  ok('…and it is gone once the fade is over', fadeW.cards().length === 0, String(fadeW.cards().length));

  const call = storm(); call.cycle('focus');
  press(call.cards()[0], 'call'); call.advance(300);
  ok('Call dials the lead and closes the card', call.win.location.href === 'tel:5135550142' && call.cards().length === 0, call.win.location.href + ' / ' + call.cards().length);
  ok('…and the customer stays quiet', quiet(call));
  const noPhone = makeWorld({ phone: true, ls: 'ok', leads: [Object.assign({}, LEAD, { phone: '' })], estimates: [est('E1', 18000, 1)] });
  noPhone.cycle('focus');
  press(noPhone.cards()[0], 'call'); noPhone.advance(300);
  ok('Call with no phone on the lead says so (toast) and closes the card', JSON.stringify(noPhone.toasts) === JSON.stringify([['No phone number on this lead', 'info']]) && noPhone.win.location.href === '/pro/dashboard.html' && noPhone.cards().length === 0, JSON.stringify(noPhone.toasts));

  const view = storm(); view.cycle('focus');
  press(view.cards()[0], 'view'); view.advance(300);
  ok('View opens the lead in the card modal, not a page load', view.opened.join() === 'L1' && view.win.location.href === '/pro/dashboard.html', view.opened.join() + ' ' + view.win.location.href);
  ok('…closes the card and keeps the customer quiet', view.cards().length === 0 && quiet(view));
  const noModal = makeWorld({ phone: true, ls: 'ok', modal: false, leads: [LEAD], estimates: [est('E1', 18000, 1)] });
  noModal.cycle('focus');
  press(noModal.cards()[0], 'view');
  ok('View with no card modal on the page falls back to the customer page', noModal.win.location.href === '/pro/customer.html?id=L1', noModal.win.location.href);

  const retire = storm(); retire.cycle('focus'); retire.advance(46000);
  ok('a card nobody touched retires itself after 45 s…', retire.cards().length === 0, String(retire.cards().length));
  ok('…and its customer stays quiet on every later signal', quiet(retire));

  const cd = makeWorld({ phone: true, ls: 'ok', leads: [withPortal(LEAD, 1)] });
  cd.cycle('focus'); dismiss(cd);
  cd.advance(10 * MIN); cd.win._leads[0].lastPortalOpenAt = new Date(cd.now() - 1000).toISOString(); cd.cycle('focus');
  ok('a new view 10 min after the dismissal stays quiet (30 min cooldown)', cd.cards().length === 0, String(cd.cards().length));
  cd.advance(25 * MIN); cd.win._leads[0].lastPortalOpenAt = new Date(cd.now() - 1000).toISOString(); cd.cycle('focus');
  ok('…a view after the cooldown strikes again', cd.cards().length === 1, String(cd.cards().length));

  // The 30 minutes run from the rep's last touch of the card (the dismissal), not from the moment it first showed.
  const lt = makeWorld({ phone: true, ls: 'ok', leads: [withPortal(LEAD, 0.5)] });
  lt.cycle('focus'); lt.advance(40000); dismiss(lt);
  const shownAt = NOW + 400, closedAt = lt.now() - 300;
  lt.advance(shownAt + 30 * MIN + 5000 - lt.now()); lt.win._leads[0].lastPortalOpenAt = new Date(shownAt + 30 * MIN + 2000).toISOString(); lt.cycle('focus');
  ok('a card dismissed 40 s after it showed keeps its customer quiet for 30 min from the dismissal: a view 30 min after it SHOWED is dropped', lt.cards().length === 0, String(lt.cards().length));
  lt.advance(closedAt + 30 * MIN + 5000 - lt.now()); lt.win._leads[0].lastPortalOpenAt = new Date(closedAt + 30 * MIN + 2000).toISOString(); lt.cycle('focus');
  ok('…and one 30 min after the dismissal strikes', lt.cards().length === 1, String(lt.cards().length));
}

// ── 7. a newer view refreshes the card in place ──────────────────────────
console.log('\n7. a newer view for a customer on screen refreshes the same card');
{
  const lead = withPortal(LEAD, 12);
  const w = makeWorld({ phone: true, ls: 'ok', leads: [lead] });
  w.cycle('focus');
  const card = w.cards()[0];
  ok('control: the card starts out saying when they looked ("Viewed 12 min ago")', textOf(card).includes('Viewed 12 min ago'), textOf(card));
  w.advance(30000);
  lead.lastPortalOpenAt = new Date(w.now() - 10000).toISOString();
  w.cycle('focus');
  ok('the homeowner opens the portal again: still ONE card, and it is the same element', w.cards().length === 1 && w.cards()[0] === card, String(w.cards().length));
  ok('…its sub line now says they are on the page', textOf(card).includes('Call now — they\'re on the page'), textOf(card));
  w.advance(30000);
  ok('…its 45 s retire timer restarted with the new view (original would have fired by now)', w.cards().length === 1, String(w.cards().length));
  w.advance(30000);
  ok('…and it retires 45 s after the last view', w.cards().length === 0, String(w.cards().length));
  w.cycle('focus');
  ok('…without coming back (the newer view was recorded as covered)', w.cards().length === 0 && w.strikes.length === 1, w.strikes.length + ' strikes');
  const stale = makeWorld({ phone: true, ls: 'ok', leads: [withPortal(LEAD, 12)] });
  stale.cycle('focus'); stale.advance(30000); stale.cycle('focus'); stale.advance(20000);
  ok('a refocus that brings no newer view does not extend the card: it still retires 45 s after it showed', stale.cards().length === 0, String(stale.cards().length));

  const phone2 = makeWorld({ phone: true, ls: 'ok', leads: [Object.assign({}, LEAD, { phone: '' })], estimates: [est('E1', 18000, 5)] });
  phone2.cycle('focus');
  phone2.win._leads = [LEAD]; phone2.win._estimates = [est('E1', 18000, 5), est('E2', 22000, 0.1)];
  phone2.cycle('focus');
  press(phone2.cards()[0], 'call');
  ok('Call dials the phone the refreshed card knows (the lead had none when the card first showed)', phone2.win.location.href === 'tel:5135550142', phone2.win.location.href + ' ' + JSON.stringify(phone2.toasts));
  const ren = Object.assign({}, LEAD);
  const lbl = makeWorld({ phone: true, ls: 'ok', leads: [ren], estimates: [est('E1', 18000, 5)] });
  lbl.cycle('focus');
  ren.firstName = 'Tessa'; lbl.win._estimates = [est('E1', 18000, 5), est('E2', 22000, 0.1)]; lbl.cycle('focus');
  const lb = lbl.cards().length ? btns(lbl.cards()[0]) : { call: { _attrs: {} }, view: { _attrs: {} } };
  ok('a newer view that carries a changed name updates the names a screen reader announces ("Call Tessa Fixture")', lbl.cards().length === 1 && lb.call._attrs['aria-label'] === 'Call Tessa Fixture' && lb.view._attrs['aria-label'] === 'Open Tessa Fixture', lb.call._attrs['aria-label'] + ' | ' + lb.view._attrs['aria-label']);

  const amount = makeWorld({ phone: true, ls: 'ok', leads: [LEAD], estimates: [est('E1', 18000, 1)] });
  amount.cycle('focus');
  const same = amount.cards()[0];
  amount.win._estimates = [est('E1', 18000, 1), est('E2', 41000, 0.1)];
  amount.cycle('focus');
  ok('a newer estimate view updates the title text of the same card ($18K → $41K)', amount.cards().length === 1 && amount.cards()[0] === same && textOf(same).includes('Tess Fixture is viewing your $41K estimate'), titles(amount).join(' | '));

  const notif = makeWorld({ phone: true, ls: 'ok', leads: [LEAD], estimates: [est('E1', 18000, 5)] });
  notif.cycle('focus');
  notif.win._notifications = [Object.assign({}, fvDoc, { createdAt: ts(notif.now() - 3000) })];
  notif.cycle('nbd:notifs-updated');
  ok('the live notification feed refreshes the card too, never a second one', notif.cards().length === 1 && notif.strikes.length === 1, notif.cards().length + ' cards / ' + notif.strikes.length + ' strikes');
}

// ── 8. the copy ──────────────────────────────────────────────────────────
console.log('\n8. the sub line is true: "call now" only while they are on the page');
{
  const sub = (m) => { const w = makeWorld({ phone: true, ls: 'ok', leads: [LEAD], estimates: [est('E1', 18000, m)] }); w.cycle('focus'); return w.cards().length ? textOf(w.cards()[0]) : '(no card)'; };
  ok('under 5 min: "Call now — they\'re on the page"', sub(1).includes('Call now — they\'re on the page') && sub(4.5).includes('Call now'), sub(4.5));
  ok('5 min or more: "Viewed N min ago", never "call now"', sub(12).includes('Viewed 12 min ago') && !sub(12).includes('Call now') && sub(5).includes('Viewed 5 min ago'), sub(5));
  ok('an hour or more: "Viewed N h ago"', sub(190).includes('Viewed 3 h ago') && sub(60).includes('Viewed 1 h ago') && sub(59).includes('Viewed 59 min ago'), sub(190));
  ok('a view in the 6 h window is still a card (5 h 50 min)', sub(350).includes('Viewed 5 h ago'), sub(350));
}

// ── 9. what the DOM carries ──────────────────────────────────────────────
console.log('\n9. the card is built from text nodes, with no inline styles, and is announced');
{
  const w = makeWorld({ phone: true, ls: 'ok', leads: [LEAD], estimates: [est('E1', 18000, 1)] });
  w.cycle('focus');
  const stack = w.stack(), card = w.cards()[0], b = btns(card);
  ok('the stack is a polite live region on the body', !!stack && stack._attrs.role === 'status' && stack._attrs['aria-live'] === 'polite' && stack.parentNode === w.body, stack && JSON.stringify(stack._attrs));
  ok('the card has the three buttons, with the same labels as before ("📞 Call", "View", "✕")', b.all.length === 3 && !!b.call && !!b.view && !!b.x);
  ok('…each named for a screen reader ("Call Tess Fixture", "Open Tess Fixture", "Dismiss")', b.call && b.call._attrs['aria-label'] === 'Call Tess Fixture' && b.view._attrs['aria-label'] === 'Open Tess Fixture' && b.x._attrs['aria-label'] === 'Dismiss', b.all.map((x) => x._attrs['aria-label']).join(' | '));
  const ico = findAll(card, (e) => e.className.split(/\s+/).includes('nbd-bis-ico'))[0];
  ok('the flame icon is hidden from screen readers (the words already say it)', !!ico && ico._attrs['aria-hidden'] === 'true');
  ok('the module injects no <style> element', w.created.every((e) => e.tagName !== 'STYLE'));
  ok('…sets no inline style on anything (style.*, cssText, style="")', w.created.every((e) => Object.keys(e.style).length === 0 && !('style' in e._attrs)));
  ok('…and never writes innerHTML', w.created.every((e) => e.innerHTML === ''));

  const hostile = { id: 'H', firstName: '<img src=x onerror=alert(1)>', lastName: '"&\'', phone: '1', stage: 'estimate sent', lastPortalOpenAt: minsAgo(1) };
  const h = makeWorld({ phone: true, ls: 'ok', leads: [hostile] });
  h.cycle('focus');
  ok('a hostile customer name is shown verbatim, as text', showsOne(h, '<img src=x onerror=alert(1)> "&\' is viewing your portal'), titles(h).join(' | '));
  ok('…and never lands in markup (no innerHTML anywhere, so no live tag)', h.created.every((e) => e.innerHTML === '') && h.created.every((e) => e.tagName !== 'IMG'));

  // A leadId is data from a notification (a user can plant their own): a key like "__proto__" must not reach Object.prototype or abort the scan.
  for (const id of ['__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
    const evil = { id: 'evil', type: 'estimate_viewed', leadId: id, estimateId: 'EX', customerName: 'Evil', customerPhone: '(000) 000-0000', estimateAmount: 99999, createdAt: ts(NOW - 5000) };
    const p = makeWorld({ phone: true, ls: 'ok', leads: [LEAD], estimates: [est('E1', 18000, 1)], notifications: [evil] });
    p.cycle('focus');
    const planted = titles(p).join(' | ');
    dismiss(p); p.cycle('focus');
    ok('a notification whose leadId is "' + id + '" writes nothing onto Object.prototype, gets its own card like any customer, and does not stop the real customer\'s card behind it',
      p.proto() === ',,,' && /^🔥 Evil is viewing/.test(planted) && showsOne(p, 'Tess Fixture is viewing your $18K estimate'), p.proto() + ' / ' + planted + ' / ' + titles(p).join(' | '));
  }
  // ...and a lead whose own id is such a word is a customer like any other: one card, once (not none, not one per refocus).
  for (const id of ['constructor', 'toString', 'hasOwnProperty', 'valueOf', 'isPrototypeOf', '__proto__']) {
    const odd = { id, firstName: 'Odd', lastName: 'Fixture', phone: '5555550199', stage: 'estimate sent', lastPortalOpenAt: minsAgo(1) };
    const o = makeWorld({ phone: true, ls: 'ok', leads: [odd] });
    o.cycle('focus'); o.cycle('focus');
    ok('a lead whose own id is "' + id + '" gets its one card', showsOne(o, 'Odd Fixture is viewing your portal') && o.strikes.length === 1, titles(o).join(' | ') + ' / ' + o.strikes.length + ' strikes');
  }
}

// ── 10. the triggers ─────────────────────────────────────────────────────
console.log('\n10. when it scans');
{
  const mk = (o) => makeWorld(Object.assign({ phone: true, ls: 'ok', leads: [LEAD], estimates: [est('E1', 18000, 1)] }, o));
  for (const ev of ['nbd:data-refreshed', 'focus', 'nbd:notifs-updated']) {
    const w = mk();
    w.fire(ev); w.advance(399);
    const early = w.reads;
    w.advance(2);
    ok(ev + ' scans once, after a 400 ms debounce', early === 0 && w.reads === 1 && w.cards().length === 1, early + ' reads before, ' + w.reads + ' after, ' + w.cards().length + ' cards');
  }
  const burst = mk();
  burst.fire('focus'); burst.advance(100); burst.fire('nbd:data-refreshed'); burst.advance(100); burst.fire('nbd:notifs-updated'); burst.advance(450);
  ok('a burst of triggers inside the debounce is one scan', burst.reads === 1, String(burst.reads));
  const boot = mk();
  boot.fireDoc('DOMContentLoaded'); boot.advance(2900);
  const before = boot.cards().length;
  boot.advance(200);
  ok('DOMContentLoaded scans 3 s later', before === 0 && boot.cards().length === 1, before + ' then ' + boot.cards().length);
  const hid = mk({ hidden: true });
  hid.cycle('focus'); hid.fireDoc('DOMContentLoaded'); hid.advance(3100); hid.scan();
  ok('a hidden page never strikes', hid.cards().length === 0, String(hid.cards().length));
  hid.hide(false); hid.cycle('focus');
  ok('…and strikes on the next trigger once it is visible', hid.cards().length === 1, String(hid.cards().length));
  const feeds = makeWorld({ phone: true, ls: 'ok', leads: [LEAD], notifications: [fvDoc] });
  feeds.win.BuyingIntentStrike.scanNotifs(); feeds.advance(1);
  ok('scanNotifs() strikes on the live notification feed alone', feeds.cards().length === 1, String(feeds.cards().length));
  const est1 = mk();
  est1.win.BuyingIntentStrike.scan();
  ok('scan() strikes on the estimates cache alone', est1.cards().length === 1, String(est1.cards().length));
}

// ── 11. the stylesheet (structured rules, not text) ──────────────────────
console.log('\n11. docs/pro/css/buying-intent-strike.css and its link in dashboard.html');
{
  const CSS = 'docs/pro/css/buying-intent-strike.css';
  const has = exists(CSS);
  ok('the card styles live in a stylesheet', has);
  const rules = has ? cssRules(read(CSS)) : [];
  const rule = (sel, media) => cssRule(rules, sel, media ? { media } : undefined) || {};
  const phone = '(max-width:768px)';
  const px = (v) => parseFloat(v);

  const links = parseTags(read('docs/pro/dashboard.html')).$$('link').filter((l) => /(^|\/)buying-intent-strike\.css(\?|$)/.test(l.attr('href') || ''));
  ok('dashboard.html links it with a plain stylesheet tag (not a late-loaded one: the card is styled the first time it shows)',
    links.length === 1 && links[0].attr('rel') === 'stylesheet' && !links[0].has('data-late-css') && !links[0].has('media'), links.map((l) => l.line).join());
  const scripts = parseTags(read('docs/pro/dashboard.html')).$$('script').filter((s) => (s.attr('src') || '').includes('buying-intent-strike'));
  ok('…and still loads the module with one deferred script tag (no new tag)', scripts.length === 1 && scripts[0].has('defer'), String(scripts.length));

  const stack = rule('#nbd-buying-intent-stack');
  ok('the stack is fixed, with a 12px gutter that respects the safe area', stack.position === 'fixed' && /max\(12px,\s*env\(safe-area-inset-left/.test(stack.left || '') && /max\(12px,\s*env\(safe-area-inset-right/.test(stack.right || ''), JSON.stringify([stack.position, stack.left, stack.right]));
  ok('…starts below the notch and the offline strip (safe area + 64px, or --nbd-top-chrome + 8px)', /safe-area-inset-top/.test(stack.top || '') && /\+\s*64px/.test(stack.top || '') && /--nbd-top-chrome,\s*0px\)\s*\+\s*8px/.test(stack.top || ''), stack.top);
  ok('…one step under the overlay layer (--z-overlay - 1 = 9999: above the FAB and the sync pill, below modals, the command palette and toasts), so it never covers their controls', /^calc\(var\(--z-overlay,\s*10000\)\s*-\s*1\)$/.test(stack['z-index'] || ''), stack['z-index']);
  ok('…and lets taps through its empty space', stack['pointer-events'] === 'none');

  const card = rule('.nbd-bis-card');
  ok('the card is as wide as the gutter allows, never wider than 420px', card.width === '100%' && card['max-width'] === '420px' && card['box-sizing'] === 'border-box', JSON.stringify([card.width, card['max-width'], card['box-sizing']]));
  ok('…takes its colours from the theme tokens (with the old fallbacks) and its shadow from --ui-elev-3', /var\(--s2,\s*#151a24\)/.test(card.background || '') && /var\(--t,\s*#e8eaf0\)/.test(card.color || '') && /var\(--green,\s*#2ECC8A\)/i.test(card.border || '') && /var\(--ui-elev-3/.test(card['box-shadow'] || ''), JSON.stringify([card.background, card.color, card.border, card['box-shadow']]));
  ok('…moves on the motion tokens, never "transition: all"', /--ui-dur-exit/.test(card.transition || '') && !/\ball\b/.test(card.transition || '') && /--ui-dur-enter/.test(card.animation || ''), JSON.stringify([card.transition, card.animation]));
  const title = rule('.nbd-bis-t');
  ok('the title wraps (no nowrap, no ellipsis)', title['overflow-wrap'] === 'anywhere' && !/nowrap|ellipsis/.test(JSON.stringify(title)), JSON.stringify(title));
  const coarse = rule('.nbd-bis-act button', phone);
  ok('on a phone every button is at least 44px tall (--tap-min)', /var\(--tap-min,\s*44px\)/.test(coarse['min-height'] || ''), coarse['min-height']);
  ok('…the dismiss button at least 44px wide', /var\(--tap-min,\s*44px\)/.test(rule('.nbd-bis-x', phone)['min-width'] || ''));
  ok('…and the action row wraps onto its own full-width line', rule('.nbd-bis-card', phone)['flex-wrap'] === 'wrap' && /^1 0 100%$|^100%$/.test(rule('.nbd-bis-act', phone).flex || rule('.nbd-bis-act', phone)['flex-basis'] || ''), JSON.stringify([rule('.nbd-bis-card', phone), rule('.nbd-bis-act', phone)]));
  ok('a card that is fading out is not tappable (a third tap during the 170 ms must not dial again)', rule('.nbd-bis-out')['pointer-events'] === 'none', JSON.stringify(rule('.nbd-bis-out')));
  const callRules = rules.filter((r) => r.selectors.includes('.nbd-bis-call'));
  ok('the Call label keeps a fixed dark fallback and, where relative colour exists, flips to black or white against the live --green (a fixed dark label is 1.8:1 on Ink, 2.3:1 on Typewriter, 2.8:1 on Daylight)',
    callRules.some((r) => r.decls.color === '#04150d') && callRules.some((r) => /^oklch\(from var\(--green/.test(r.decls.color || '')), JSON.stringify(callRules.map((r) => r.decls.color)));
  {
    // …and that flip has to read on EVERY theme's own --green: the real engine render in both modes (the way
    // tests/theme-qa.test.js drives it) plus the static themes. `l` is CSS Color 4's OKLab lightness: the label is
    // white under the threshold and black over it, so a threshold too high leaves mid-greens with a white label.
    const E = read('docs/pro/js/theme-engine.js'), tS = E.indexOf('const THEMES = {');
    const sb = { Math, __exp: null, __mode: 'dark' };
    vm.runInNewContext(E.slice(E.indexOf('function parseHex'), E.indexOf('function loadGoogleFont')) + '\n' + E.slice(tS, E.indexOf('\n  };', tS) + 5) +
      '\ngetResolvedModeFromPref = function () { return __mode; };\nthis.__exp = { parseHex, contrastRatio, generateCSSVariables, THEMES, setMode: function (m) { __mode = m; } };', sb);
    const X = sb.__exp, greens = [];
    const grab = (css) => { const g = /--green\s*:\s*(#[0-9a-f]{3,6})\b/i.exec(css); if (g) greens.push(g[1]); };
    Object.keys(X.THEMES).forEach((id) => { const t = X.THEMES[id]; if (t && t.colors && t.colors.bg) ['dark', 'light'].forEach((m) => { X.setMode(m); grab(X.generateCSSVariables(t, id)); }); });
    (read('docs/pro/css/theme-system.css').match(/:root\[data-theme="[^"]+"\]\s*\{[^}]*\}/g) || []).forEach(grab);
    const lin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
    const oklabL = (h) => {
      const p = X.parseHex(h), r = lin(p.r), g = lin(p.g), b = lin(p.b);
      return 0.2104542553 * Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b) + 0.793617785 * Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b) - 0.0040720468 * Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    };
    const flip = callRules.map((r) => /^oklch\(from var\(--green,\s*[^)]*\)\s*clamp\(0,\s*\(([\d.]+)\s*-\s*l\)\s*\*\s*1000,\s*1\)\s*0\s*0\)$/.exec(r.decls.color || '')).find(Boolean);
    const T = flip ? parseFloat(flip[1]) : NaN;
    const bad = greens.map((g) => [g, X.contrastRatio(oklabL(g) < T ? '#ffffff' : '#000000', g)]).filter((x) => !(x[1] >= 4.5));
    ok('…on every theme in both modes the flipped label clears 4.5:1 against that theme\'s own --green (' + greens.length + ' themes and modes swept)',
      Number.isFinite(T) && greens.length >= 100 && bad.length === 0, 'threshold ' + T + ', ' + greens.length + ' swept, failing: ' + bad.slice(0, 5).map((x) => x[0] + ' ' + x[1].toFixed(2)).join('; '));
    ok('…and that sweep has teeth: the fixed #04150d alone is under 4.5:1 on some of those themes', greens.some((g) => X.contrastRatio('#04150d', g) < 4.5));
  }
  ok('desktop keeps compact buttons (about 30px)', px(rule('.nbd-bis-act button')['min-height']) >= 28 && px(rule('.nbd-bis-act button')['min-height']) <= 34, rule('.nbd-bis-act button')['min-height']);
  const sizes = rules.map((r) => r.decls['font-size']).filter(Boolean).map(px);
  ok('no text under 11px anywhere in it', sizes.length > 0 && sizes.every((s) => s >= 11), sizes.join());
  ok('it honours prefers-reduced-motion', rules.some((r) => /prefers-reduced-motion:reduce/.test(r.media || '') && (r.decls.animation === 'none' || r.decls.transition === 'none')));

  // Every class the module puts on an element (while a card shows, fades and is gone) must have a rule.
  const w = makeWorld({ phone: true, ls: 'ok', leads: [LEAD], estimates: [est('E1', 18000, 1)] });
  w.cycle('focus'); press(w.cards()[0], 'x');
  const used = new Set(w.created.flatMap((e) => e.className.split(/\s+/)).filter(Boolean));
  const styled = new Set(rules.flatMap((r) => r.selectors).join(' ').match(/\.[\w-]+/g) || []);
  const missing = [...used].filter((c) => !styled.has('.' + c));
  ok('every class the module sets is styled by the stylesheet (' + [...used].join(' ') + ')', used.size >= 8 && missing.length === 0, 'unstyled: ' + missing.join(' '));
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) { console.log('FAILED:\n  - ' + fails.join('\n  - ')); process.exit(1); }

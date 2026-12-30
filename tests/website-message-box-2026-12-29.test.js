/**
 * tests/website-message-box-2026-12-29.test.js: the public site's message box.
 *
 * Joe's terms: "a message box, not a chatbot: it saves a lead, nothing answers by
 * itself, replies are drafts." So:
 *   A. it ships OFF, from one switch, and with the switch on it still stays off
 *      single-purpose, legal and noindex pages
 *   B. the box posts one contact lead through the shared gateway client, with its
 *      own source, and never loads or calls anything else
 *   C. the gateway takes a phone OR an email for this source only
 *   D. a follow-up message on the same day still alerts Joe
 *   E. nothing answers the sender: no automatic email or text, whatever is switched on
 *
 * Runs the real nbd-nav.js, message-box.js, submitPublicLead and lead-alert.js.
 * Synthetic data. Run: node tests/website-message-box-2026-12-29.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const Module = require('module');
const { cssRule, cssRules } = require('./lib/src-kit');

const ROOT = path.join(__dirname, '..');
const F = (rel) => path.join(ROOT, 'functions', rel);
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
let passed = 0, failed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' — ' + JSON.stringify(detail) : '')); }
}
const settle = async () => { for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r)); };

// ── A. the switch and the pages ──────────────────────────────────────────
const NAV = read('docs/assets/js/nbd-nav.js');
const NAV_ON = NAV.replace('var MESSAGE_BOX_ON = false;', 'var MESSAGE_BOX_ON = true;');
/** Run nbd-nav.js as this page and return what it put in <head>. */
function navOn(src, pathname, robots, optOut) {
  const added = [];
  const document = {
    readyState: 'complete', documentElement: { style: { setProperty() {}, scrollBehavior: '' }, scrollHeight: 0 },
    head: { appendChild: (e) => added.push(e) },
    body: { hasAttribute: () => !!optOut, classList: { add() {}, remove() {}, contains: () => false } },
    getElementById: () => null, querySelectorAll: () => [], addEventListener() {},
    querySelector: (s) => (s === 'meta[name="robots"]' && robots ? { getAttribute: () => robots } : null),
    createElement: (tag) => ({ tag }),
  };
  const window = { document, location: { pathname }, addEventListener() {}, setTimeout, requestAnimationFrame() {} };
  window.window = window;
  vm.runInNewContext(src, window, { filename: 'nbd-nav.js' });
  return added.map((e) => e.src || e.href);
}

(async () => {
  console.log('\nA. off, from one switch; then only where it belongs');
  ok('it ships off: nothing is requested on any page', navOn(NAV, '/').length === 0 && navOn(NAV, '/services/roof-repair').length === 0);
  ok('that one switch turns it on: one stylesheet and one script, both versioned', JSON.stringify(navOn(NAV_ON, '/')) === JSON.stringify(['/assets/css/message-box.css?v=1', '/assets/js/message-box.js?v=1']), navOn(NAV_ON, '/'));
  ok('both files exist', fs.existsSync(path.join(ROOT, 'docs/assets/css/message-box.css')) && fs.existsSync(path.join(ROOT, 'docs/assets/js/message-box.js')));
  for (const p of ['/', '/services', '/services/roof-repair', '/areas/mason-oh', '/blog', '/blog/any-post', '/our-work', '/our-work/a-job', '/guides/a-guide', '/about', '/the-pledge', '/partners', '/credentials', '/free-tools', '/repair-or-replace', '/visualizer']) {
    if (!navOn(NAV_ON, p, 'index, follow').length) ok('on ' + p, false);
  }
  ok('home, services, towns, blog, our work, guides, about, partners, credentials and tools get it', true);
  const none = ['/estimate', '/estimate.html', '/roof-check', '/roof-health-report', '/storm-alerts', '/free-roof', '/free-roof/', '/review', '/search', '/careers', '/privacy', '/terms', '/sms-program', '/404.html', '/pro', '/pro/portal.html', '/pro/sign', '/admin/x', '/sites/oaks', '/sites/free-guide', '/tools/x', '/dev/x'];
  ok('single-purpose, legal, CRM, portal, signing and other companies\' pages never do', none.every((p) => !navOn(NAV_ON, p).length), none.filter((p) => navOn(NAV_ON, p).length));
  ok('a noindex page never does', !navOn(NAV_ON, '/blog/a-scheduled-post', 'noindex, follow').length);
  ok('a page can opt out', !navOn(NAV_ON, '/about', '', true).length);
  ok('/free-tools and /reviews-like names are not caught by the list', navOn(NAV_ON, '/free-tools').length === 2 && navOn(NAV_ON, '/services/roof-inspection').length === 2);

  // ── B. the box ───────────────────────────────────────────────────────────
  console.log('\nB. the box posts one contact lead and nothing else');
  const BOX = read('docs/assets/js/message-box.js');
  const CSS = read('docs/assets/css/message-box.css');
  function box(reply, opts) {
    const o = opts || {};
    const els = {}, events = [], posts = [], scripts = []; let html = '';
    const mk = (id) => ({
      id, value: '', checked: false, hidden: false, disabled: false, textContent: '', attrs: {}, listeners: {}, focused: 0, cls: new Set(),
      style: { props: {}, setProperty(k, v) { this.props[k] = v; }, removeProperty(k) { delete this.props[k]; } },
      setAttribute(k, v) { this.attrs[k] = String(v); }, getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }, removeAttribute(k) { delete this.attrs[k]; },
      addEventListener(t, fn) { (this.listeners[t] = this.listeners[t] || []).push(fn); }, focus() { this.focused++; },
      contains: () => false, reset() { this.wasReset = true; },
      get classList() { const c = this.cls; return { add: (x) => c.add(x), remove: (x) => c.delete(x), contains: (x) => c.has(x), toggle: (x, on) => (on ? c.add(x) : c.delete(x)) }; },
    });
    const root = mk('root');
    Object.defineProperty(root, 'innerHTML', { set(v) { html = v; } });
    const ios = [];
    const document = {
      body: { appendChild() {} }, head: { appendChild: (s) => scripts.push(s.src) }, listeners: {},
      createElement: (t) => (t === 'div' ? root : mk(t)),
      getElementById: (id) => (html.includes('id="' + id + '"') ? (els[id] = els[id] || Object.assign(mk(id), { attrs: Object.fromEntries([...new RegExp('<[^>]*id="' + id + '"[^>]*>').exec(html)[0].matchAll(/ (data-[a-z-]+)="([^"]*)"/g)].map((m) => [m[1], m[2]])) })) : null),
      querySelectorAll: (s) => (s === 'form' ? (o.forms || []) : (o.bars || [])),
      addEventListener(t, fn) { this.listeners[t] = fn; },
    };
    const window = {
      document, location: { pathname: '/services/roof-repair' }, addEventListener() {}, console: { warn() {} },
      getComputedStyle: (b) => ({ position: b.position }), gtag: (k, n, p) => events.push([n, p]),
      IntersectionObserver: class { constructor(cb) { this.cb = cb; ios.push(this); this.seen = []; } observe(f) { this.seen.push(f); } },
      submitPublicLead: async (kind, fields) => { posts.push({ kind, fields }); return reply || { ok: true, id: 'x' }; },
    };
    window.window = window;
    vm.runInNewContext(BOX, window, { filename: 'message-box.js' });
    const $ = (id) => document.getElementById(id);
    return { $, root, html, events, posts, scripts, ios, document,
      open: () => $('nmbBtn').listeners.click[0](), send: async () => { $('nmbForm').listeners.submit[0]({ preventDefault() {} }); await settle(); } };
  }
  {
    const b = box();
    ok('closed until the button is pressed; then the name field has focus', /id="nmbPanel"[^>]*hidden/.test(b.html) && !b.$('nmbName').focused);
    b.open();
    ok('open: aria-expanded, and focus moves in', b.$('nmbPanel').hidden === false && b.$('nmbBtn').attrs['aria-expanded'] === 'true' && b.$('nmbName').focused === 1);
    b.document.listeners.keydown({ key: 'Escape' });
    ok('Escape closes it and gives focus back to the button', b.$('nmbPanel').hidden === true && b.$('nmbBtn').focused === 1);
    b.open();
    await b.send();
    ok('an empty send says what is missing and posts nothing', b.posts.length === 0 && b.$('nmbErr').textContent === 'Please add your name, a phone number or an email, and your message.', b.$('nmbErr').textContent);
    ok('the fields at fault are marked and tied to the message', b.$('nmbName').attrs['aria-invalid'] === 'true' && b.$('nmbName').attrs['aria-describedby'] === 'nmbErr');
    Object.assign(b.$('nmbName'), { value: ' Pat Q Smith ' }); b.$('nmbPhone').value = '555-01'; b.$('nmbText').value = '<b>Water</b> is coming in';
    await b.send();
    ok('a short phone number is refused', b.posts.length === 0 && /10-digit phone/.test(b.$('nmbErr').textContent));
    b.$('nmbPhone').value = '(513) 555-0142'; b.$('nmb-consent').checked = true; b.$('nmbAddr').value = '1 Test St';
    await b.send();
    const p = b.posts[0] || { fields: {} };
    ok('it posts kind contact, the one path every public form uses', b.posts.length === 1 && p.kind === 'contact');
    ok('its own source, with the page', p.fields.source === 'message-box:/services/roof-repair', p.fields);
    ok('name split, message as typed, consent as ticked', p.fields.firstName === 'Pat' && p.fields.lastName === 'Q Smith' && p.fields.message === '<b>Water</b> is coming in' && p.fields.tcpaConsent === true && p.fields.tcpaConsentShown === 'tcpa-v4-2026-12-29' && p.fields.address === '1 Test St' && p.fields.nbd_hp === '');
    ok('the thank-you promises no time', b.$('nmbOk').textContent === 'Got your message. Joe will get back to you.' && b.$('nmbPanel').cls.has('is-sent'));
    ok('analytics gets no typed value', !/Pat|555|Water|Test St/.test(JSON.stringify(b.events)), b.events);
  }
  {
    const b = box();
    b.open(); b.$('nmbName').value = 'Pat'; b.$('nmbEmail').value = 'pat@example.com'; b.$('nmbText').value = 'Question about gutters'; b.$('nmb-consent').checked = true;
    await b.send();
    const f = (b.posts[0] || { fields: {} }).fields;
    ok('an email alone is enough: no phone key, and no consent stored for a number nobody gave', f.email === 'pat@example.com' && !('phone' in f) && f.tcpaConsent === false, f);
  }
  {
    const b = box({ ok: false, friendly: true, reason: 'Try again soon.' });
    b.open(); b.$('nmbName').value = 'Pat'; b.$('nmbPhone').value = '5135550142'; b.$('nmbText').value = 'Hi';
    await b.send();
    ok('a failed send says so, keeps the words and can be pressed again', b.$('nmbErr').textContent === 'Try again soon.' && b.$('nmbText').value === 'Hi' && !b.$('nmbForm').wasReset && b.$('nmbSend').disabled === false);
  }
  {
    const bar = (position, height) => ({ position, getBoundingClientRect: () => ({ height }) });
    ok('it sits above the phone call bar', box(null, { bars: [bar('fixed', 95)] }).root.style.props['--nmb-bottom'] === '95px');
    ok('and in the corner when the bar is hidden (wide screens)', !('--nmb-bottom' in box(null, { bars: [bar('static', 0)] }).root.style.props));
    const form = {}; const b = box(null, { forms: [form] });
    b.ios[0].cb([{ target: form, isIntersecting: true }]);
    const away = b.root.cls.has('nmb-away');
    b.ios[0].cb([{ target: form, isIntersecting: false }]);
    ok('it leaves while one of the page\'s own forms is on screen, and comes back', away && !b.root.cls.has('nmb-away'));
  }
  {
    const code = BOX.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '');
    ok('the only thing it ever loads is the shared gateway client', JSON.stringify((code.match(/\/[a-z/-]+\.js/g) || [])) === '["/assets/js/public-lead-submit.js"]');
    ok('it never calls anything itself, AI least of all', !/fetch\(|XMLHttpRequest|sendBeacon|claude|openai|askJoe|publicFunnelAI/i.test(code));
    ok('no inline style or handler in its markup (CSP)', !/ style="| on[a-z]+="/.test(box().html));
    ok('iOS 12 floor: no ?. or ??', !/\?\.|\?\?/.test(code));
    ok('under the header and drawer, and hidden while the drawer is open', cssRule(CSS, '.nmb-btn')['z-index'] === '998' && cssRule(CSS, '.nmb-panel')['z-index'] === '1050' && cssRule(CSS, 'body.nbd-nav-open .nmb').visibility === 'hidden');
    ok('brand colours, 8px and pill corners only', cssRules(CSS).every((r) => !/#E8720C|#F08030|#6b7280/i.test(JSON.stringify(r.decls)) && (!r.decls['border-radius'] || /^(8|100)px$/.test(r.decls['border-radius']))));
  }

  // ── C, D. the gateway ────────────────────────────────────────────────────
  console.log('\nC. the gateway: a phone or an email, for this source only');
  process.env.NBD_OWNER_UID = 'owner-uid-test';
  const realLoad = Module._load; let stubs = null;
  Module._load = function (r) { return stubs && Object.prototype.hasOwnProperty.call(stubs, r) ? stubs[r] : realLoad.apply(this, arguments); };
  const logger = { info() {}, warn() {}, error() {} };
  const base = () => ({
    './messaging-controls': require('./lib/messaging-controls-stub'),
    'firebase-functions/v2/https': { onRequest: (o, h) => ({ __handler: h }), onCall: (o, h) => ({ __handler: h }), HttpsError: class extends Error {} },
    'firebase-functions/v2/firestore': { onDocumentCreated: (o, h) => ({ __handler: h }) },
    'firebase-functions/params': { defineSecret: (name) => ({ name, value: () => 'test-' + name }) },
    'firebase-functions/v2': { logger },
  });
  const counts = new Map(), calls = [];
  const limiter = async (ns, key, limit) => {
    if (ns === 'publicLead:ip') return;
    calls.push(ns + ' ' + key);
    const k = ns + '|' + key, n = counts.get(k) || 0;
    if (n >= limit) { const e = new Error('rate_limited'); e.rateLimited = true; throw e; }
    counts.set(k, n + 1);
  };
  const added = [];
  stubs = Object.assign(base(), {
    'firebase-admin/firestore': { getFirestore: () => ({ collection: (name) => ({ add: async (row) => { added.push({ name, row }); return { id: 'd' + added.length }; }, doc: () => ({ get: async () => ({ exists: false }) }) }) }), FieldValue: { serverTimestamp: () => 'TS' } },
    '../integrations/upstash-ratelimit': { enforceRateLimit: limiter, httpRateLimit: async () => true, clientIp: () => '198.51.100.7', provider: 'stub' },
    '../integrations/turnstile': { verifyTurnstile: async () => ({ ok: true, configured: false }) },
  });
  const GW = require(F('handlers/integrations.js'));
  const post = async (body) => {
    const res = { code: 200, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; }, set() { return this; } };
    const n = added.length;
    await GW.submitPublicLead.__handler({ method: 'POST', headers: {}, body: Object.assign({ kind: 'contact' }, body) }, res);
    return { code: res.code, row: added.length > n ? added[added.length - 1].row : null };
  };
  const src = 'message-box:/about';
  const mail = await post({ firstName: 'Pat', email: 'pat@example.com', message: 'Hi there', source: src });
  ok('message box, email and no phone: stored', mail.code === 200 && mail.row && mail.row.email === 'pat@example.com' && !('phone' in mail.row), mail);
  ok('message box, neither: refused', (await post({ firstName: 'Pat', message: 'Hi', source: src })).code === 400);
  ok('message box, a broken email and no phone: refused', (await post({ firstName: 'Pat', email: 'pat@', message: 'Hi', source: src })).code === 400);
  ok('message box, no message: refused', (await post({ firstName: 'Pat', phone: '5135550101', source: src })).code === 400);
  ok('message box, a bad phone: still refused, even with an email', (await post({ firstName: 'Pat', phone: '12345', email: 'pat@example.com', message: 'Hi', source: src })).code === 400);
  ok('every other contact form still needs a phone', (await post({ firstName: 'Pat', email: 'pat@example.com', message: 'Hi', source: 'page-form:/about' })).code === 400);
  ok('markup never reaches the CRM', (await post({ firstName: 'Pat', phone: '5135550102', message: '<img src=x>', source: src })).row.message === 'img src=x');

  console.log('\nD. a later message the same day still reaches Joe');
  const form = await post({ firstName: 'Sam', phone: '(513) 555-0110', source: 'page-form:/x' });
  const m1 = await post({ firstName: 'Sam', phone: '513-555-0110', message: 'It is leaking now', source: src });
  ok('a form this morning, a message tonight: both alert', !form.row.alertSuppressed && !m1.row.alertSuppressed && !m1.row.duplicateLead, m1.row);
  await post({ firstName: 'Sam', phone: '5135550110', message: '2', source: src });
  await post({ firstName: 'Sam', phone: '5135550110', message: '3', source: src });
  const m4 = await post({ firstName: 'Sam', phone: '5135550110', message: '4', source: src });
  ok('the fourth in a day is stored but quiet', m4.code === 200 && m4.row.alertSuppressed === 'duplicate', m4.row);
  ok('an email-only sender is counted by email', calls.includes('publicLead:message24h nbd|pat@example.com'));
  ok('a second FORM from one phone is still a repeat', (await post({ firstName: 'Sam', phone: '5135550110', source: 'page-form:/y' })).row.alertSuppressed === 'duplicate');

  // ── E. nothing answers ───────────────────────────────────────────────────
  console.log('\nE. Joe is alerted; nothing answers the sender');
  const emails = [], texts = [];
  stubs = Object.assign(base(), {
    resend: { Resend: class { constructor() { this.emails = { send: async (p) => { emails.push(p); return { data: { id: 'e' }, error: null }; } }; } } },
    twilio: () => ({ messages: { create: async (m) => { texts.push(m); return { sid: 'S' }; } } }),
    'firebase-admin/firestore': { FieldValue: { serverTimestamp: () => 'TS' }, getFirestore: () => ({ collection: () => ({ add: async () => ({ id: 'o' }), doc: () => ({ get: async () => ({ exists: false }), update: async () => {}, create: async () => {} }) }) }) },
    './rate-limit': { enforceRateLimit: async () => ({}), rateLimitIpKey: (x) => x },
    './push-functions': { sendCustomNotification: async () => ({ sent: 1 }) },
  });
  const LA = require(F('lead-alert.js'));
  const fire = (doc) => LA.leadAlertContact.__handler({ data: { data: () => doc }, params: { leadId: 'a' } });
  const toSender = () => emails.filter((e) => [].concat(e.to).join().includes('@example.com')).length + texts.filter((t) => /5135550199/.test(t.to)).length;
  await fire({ firstName: 'Pat', phone: '5135550199', email: 'one@example.com', message: 'Hello', source: 'page-form:/a', tcpaConsent: true });
  ok('control: an ordinary form gets its acknowledgement in this harness', toSender() === 1, emails.map((e) => e.to));
  emails.length = 0; texts.length = 0;
  await fire({ firstName: 'Pat', phone: '5135550199', email: 'two@example.com', message: 'Hello', source: src, tcpaConsent: true });
  ok('a message box lead: Joe\'s alert goes out, the sender gets nothing', toSender() === 0 && emails.some((e) => /Website message/.test(e.subject + e.html)), emails.map((e) => e.subject));
  stubs = null;
  const FU = read('functions/lead-followup.js');
  ok('the quiet-lead follow-up email skips it, before anything is claimed', FU.indexOf('L.isMessageBox(collection, d)') > 0 && FU.indexOf('L.isMessageBox(collection, d)') < FU.indexOf('followUpEmailSentAt)'));
  const L = require(F('lead-bridge-logic.js'));
  const card = L.mapPublicLeadToLead({ collection: 'contact_leads', sourceId: 's', ownerUid: 'o', companyId: 'o', data: { firstName: 'Pat', email: 'p@example.com', message: 'Hello', source: src } });
  ok('the CRM card says where it came from and holds the message', card.source === 'Website — Message box' && card.sourcePage === src && card.notes.split('\n')[0] === 'Message from them: “Hello”', card);
  ok('another company\'s or form\'s source is untouched', L.mapPublicLeadToLead({ collection: 'contact_leads', data: { firstName: 'P', source: 'homepage' } }).source === 'Website — Contact form' && !L.isMessageBox('inspect_leads', { source: src }));
  const FA = read('functions/public-funnel-ai-logic.js');
  ok('the public AI endpoint knows nothing of the message box', !/message-box/.test(FA));

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('FAILED: ' + fails.join(' | ')); process.exit(1); }
})();

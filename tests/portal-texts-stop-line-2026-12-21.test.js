/**
 * tests/portal-texts-stop-line-2026-12-21.test.js
 *
 * WHY (Grok QA 2026-12-20, sweep 4B): the two seeded portal texts named no business and had no way to opt out,
 * and the portal email ended with no way to reach the company. PortalLinkHelpers now passes every portal text
 * through TemplatesLibrary.smsFooter (the company name + "Reply STOP to opt out." when missing) and every portal
 * email through emailFooter (the company's phone, email and website when the body lacks the phone). The company
 * is the tenant's own brand (window._brand); a blank part is left out, never NBD's.
 *
 * Runs templates-library.js and portal-link-helpers.js for real in one vm (the harness of
 * tests/portal-share-no-double-send.test.js) and reads what reaches NBDComms.
 * Zero deps. Run: node tests/portal-texts-stop-line-2026-12-21.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const TL = fs.readFileSync(path.join(ROOT, 'docs/pro/js/templates-library.js'), 'utf8');
const PLH = fs.readFileSync(path.join(ROOT, 'docs/pro/js/portal-link-helpers.js'), 'utf8');

let passed = 0, failed = 0;
const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail ? '\n      ' + detail : '')); }
}

function flush() { return new Promise((r) => setImmediate(r)); }
async function settle(n) { for (let i = 0; i < (n || 6); i++) await flush(); }

// Resolves with the promise's value, or the sentinel PENDING if it has not
// settled after a few macrotask turns.
const PENDING = { pending: true };
async function peek(p) {
  let v = PENDING;
  p.then((x) => { v = x; }, (e) => { v = { threw: e }; });
  await settle(4);
  return v;
}

// ── Fake DOM: just enough for the picker + manager overlays ───────────────
function makeDom() {
  const body = { children: [], appendChild(c) { this.children.push(c); c.parent = this; }, removeChild(c) { this.children = this.children.filter((x) => x !== c); } };
  class FakeEl {
    constructor(tag) {
      this.tagName = String(tag || 'div').toUpperCase();
      this.style = {}; this.attrs = {}; this.listeners = {}; this.sub = {};
      this.pickBtns = []; this._html = ''; this.value = ''; this.id = '';
    }
    setAttribute(k, v) { this.attrs[k] = String(v); }
    getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null; }
    addEventListener(t, fn) { (this.listeners[t] = this.listeners[t] || []).push(fn); }
    removeEventListener(t, fn) { this.listeners[t] = (this.listeners[t] || []).filter((f) => f !== fn); }
    set innerHTML(h) {
      this._html = String(h); this.sub = {};
      this.pickBtns = Array.from(this._html.matchAll(/data-tpl-pick="([^"]*)"/g)).map((m) => {
        const b = new FakeEl('button'); b.attrs['data-tpl-pick'] = m[1]; return b;
      });
    }
    get innerHTML() { return this._html; }
    querySelector(sel) {
      if (sel === '[data-tpl-pick]') return this.pickBtns[0] || null;
      if (!this.sub[sel]) this.sub[sel] = new FakeEl('x');
      return this.sub[sel];
    }
    querySelectorAll(sel) { return sel === '[data-tpl-pick]' ? this.pickBtns.slice() : []; }
    fire(type) { (this.listeners[type] || []).slice().forEach((fn) => fn({ target: this, key: '' })); }
    remove() { body.removeChild(this); }
    focus() {} select() {}
  }
  const docListeners = {};
  const document = {
    body,
    createElement: (t) => new FakeEl(t),
    getElementById: () => null,
    addEventListener(t, fn) { (docListeners[t] = docListeners[t] || []).push(fn); },
    removeEventListener(t, fn) { docListeners[t] = (docListeners[t] || []).filter((f) => f !== fn); },
    execCommand: () => false,
  };
  return { document, body };
}

function load(opts) {
  opts = opts || {};
  const store = {};
  const toasts = [];
  const sms = [];
  const email = [];
  const minted = [];
  const { document, body } = makeDom();
  const win = {
    console: { log() {}, warn() {}, error() {}, info() {} },
    setTimeout, clearTimeout, URL, Promise, Date, Math, JSON, Object, Array, String,
    Number, Boolean, RegExp, Error, Set, Map, encodeURIComponent,
    document,
    navigator: {},
    location: { href: '', origin: 'https://example.test' },
    localStorage: {
      getItem: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); },
      removeItem: (k) => { delete store[k]; },
    },
    showToast: (msg, kind) => { toasts.push([kind, String(msg)]); },
    dispatchEvent() {},
    // The rep says yes to the confirm step before every platform send
    // (CRM-028, 2026-12-14); tests/crm-master-fix-g4-2026-12-14.test.js drives the No.
    nbdConfirm: async () => true,
    _leads: [],
    _brand: () => opts.brand || {},
    // Dashboard-shape minter. Async like the real createPortalToken callable,
    // so two taps both reach `await resolveUrl` before either picks.
    _mintPortalUrl: async (id) => {
      minted.push(id);
      await flush();
      if (opts.mintFails && opts.mintFails(id, minted.length)) throw new Error('mint failed');
      return 'https://example.test/pro/portal.html?token=TOK-' + id;
    },
    NBDComms: {
      sendSMS: async (a) => { sms.push(a); await flush(); return { success: true, mode: 'platform', sid: 'SM' + sms.length }; },
      sendEmail: async (a) => { email.push(a); await flush(); return { success: true, mode: 'platform', id: 'EM' + email.length }; },
    },
  };
  win.window = win;
  vm.createContext(win);
  vm.runInContext(TL, win, { filename: 'templates-library.js' });
  vm.runInContext(PLH, win, { filename: 'portal-link-helpers.js' });
  return {
    win, toasts, sms, email, minted, body,
    TL: win.TemplatesLibrary, PLH: win.PortalLinkHelpers,
    pickers: () => body.children.filter((c) => c.id === 'nbd-templates-picker-overlay'),
  };
}

const LEAD_A = { id: 'lead-A', firstName: 'Dana', phone: '(513) 555-0101', email: 'dana@example.test' };
const LEAD_B = { id: 'lead-B', firstName: 'Lee', phone: '(513) 555-0202', email: 'lee@example.test' };

const NBD = { dbaName: 'No Big Deal Home Solutions', legalName: 'No Big Deal Home Solutions',
  contact: { phone: '(859) 420-7382', email: 'info@nobigdealwithjoedeal.com', website: 'nobigdealwithjoedeal.com' } };

(async () => {
  console.log('PORTAL TEXTS AND EMAILS — company, STOP line, contact footer');

  // The seeded "Portal link · initial" text, pinned as the default so no picker opens.
  {
    const h = load({ brand: NBD });
    const seed = h.TL.list('sms').find((t) => /initial/.test(t.name));
    h.TL.setDefault(seed.id);
    await h.PLH.smsForLead(Object.assign({}, LEAD_A));
    const msg = (h.sms[0] || {}).message || '';
    ok('the seeded portal text goes out once', h.sms.length === 1, String(h.sms.length));
    ok('...naming the company and ending with the STOP line',
      /\/share\/TOK-lead-A – No Big Deal Home Solutions\. Reply STOP to opt out\.$/.test(msg), msg);
    ok('...still greeting the customer by name', /^Hi Dana, here's your project portal/.test(msg), msg);
  }

  // A rep's own template that already says STOP and names the company is sent as written.
  {
    const h = load({ brand: NBD });
    const own = 'Hi {firstName}, No Big Deal Home Solutions here: {portalUrl} Text STOP to stop these.';
    h.TL.save({ name: 'Mine', channel: 'sms', body: own });
    h.TL.setDefault(h.TL.list('sms').find((t) => t.name === 'Mine').id);
    await h.PLH.smsForLead(Object.assign({}, LEAD_A));
    const msg = (h.sms[0] || {}).message || '';
    ok('a text that already has a STOP line gets nothing added', msg === 'Hi Dana, No Big Deal Home Solutions here: https://example.test/share/TOK-lead-A Text STOP to stop these.', msg);
  }

  // Another company that has not set its name: the STOP line, and no NBD name.
  {
    const h = load({ brand: { legalName: '', contact: {} } });
    h.TL.setDefault(h.TL.list('sms').find((t) => /initial/.test(t.name)).id);
    await h.PLH.smsForLead(Object.assign({}, LEAD_B));
    const msg = (h.sms[0] || {}).message || '';
    ok('an unnamed company: the STOP line, and no company name made up',
      /TOK-lead-B Reply STOP to opt out\.$/.test(msg) && !/No Big Deal/.test(msg), msg);
  }

  // The seeded portal email gets the contact footer.
  {
    const h = load({ brand: NBD });
    h.TL.setDefault(h.TL.list('email')[0].id);
    await h.PLH.emailForLead(Object.assign({}, LEAD_A));
    const body = (h.email[0] || {}).body || '';
    ok('the portal email goes out once', h.email.length === 1, String(h.email.length));
    ok('...ending with the company and its phone, email and website',
      /\n\nNo Big Deal Home Solutions\n\(859\) 420-7382 · info@nobigdealwithjoedeal\.com · nobigdealwithjoedeal\.com$/.test(body), body);
  }

  // An email that already carries the company phone is left alone; the helper is idempotent.
  {
    const h = load({ brand: NBD });
    const once = h.TL.emailFooter('Hi Dana,\n\nSee you Tuesday.');
    ok('emailFooter adds the footer once', h.TL.emailFooter(once) === once && once.split('420-7382').length === 2, once);
    ok('smsFooter adds the STOP line once', h.TL.smsFooter(h.TL.smsFooter('Hi')) === 'Hi – No Big Deal Home Solutions. Reply STOP to opt out.');
  }

  // NBD's own texts are signed Joe's way; another company's never carry his name (J-097, 2026-12-29).
  {
    const h = load({ brand: NBD });
    h.win._isNbdPlatformTenant = () => true;
    const SIGNED = 'Hi Joe Deal / No Big Deal Home Solutions. Reply STOP to opt out.';
    ok('NBD: the sign-off, then the STOP line, once', h.TL.smsFooter('Hi') === SIGNED && h.TL.smsFooter(SIGNED) === SIGNED, h.TL.smsFooter('Hi'));
    ok('NBD: a text that already names the company gets only the STOP line', h.TL.smsFooter('No Big Deal Home Solutions here.') === 'No Big Deal Home Solutions here. Reply STOP to opt out.');
    h.win._isNbdPlatformTenant = () => false;
    ok('another company: never signed Joe Deal', !/Joe Deal/.test(h.TL.smsFooter('Hi')), h.TL.smsFooter('Hi'));
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.error('FAILED: ' + fails.join(' | ')); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });

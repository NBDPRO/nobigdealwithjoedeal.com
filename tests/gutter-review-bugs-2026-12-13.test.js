/**
 * tests/gutter-review-bugs-2026-12-13.test.js — CRM bugs Joe found in the
 * read-only gutter pricing review (2026-12-13).
 *
 *   1. A deep link that waits for leads (?edit=ID, ?tab=crm&lead=ID) used to
 *      act after the user had already clicked elsewhere: it popped the lead
 *      over the view they chose, or sent them to the customer page. It now
 *      stands down once they click, tap or press a key.
 *   2. "Data not loaded" flashed while loadLeads was auto-retrying a
 *      transient first-read error. It now waits out the grace period then.
 *   3. A double-click on a product's Edit stacked two editors with one id;
 *      Cancel removed the hidden one, so it seemed to need two clicks.
 *   6. The pipeline list said "No leads match" before the leads had loaded.
 *
 * Bugs 4, 5 and 7 (unpriced lines, editor prices, guard reset template) are
 * driven in tests/job-templates.test.js against the real engine.
 *
 * Zero deps. Run: node tests/gutter-review-bugs-2026-12-13.test.js
 */
'use strict';
const vm = require('vm');
const K = require('./lib/src-kit');
const T = K.suite('GUTTER REVIEW BUGS — deep links, load pill, product editor, list loading (2026-12-13)');
const { ok, section } = T;

const BOOT_SRC = K.read('docs/pro/js/dashboard-bootstrap.module.js');
const BANNER_SRC = K.read('docs/pro/js/dashboard-load-status-banner.js');
const PL_SRC = K.read('docs/pro/js/product-library.js');
const LIST_SRC = K.read('docs/pro/js/crm-list-view.js');
const DASH_HTML = K.read('docs/pro/dashboard.html');

function fakeListenerDoc() {
  const listeners = [];
  return {
    listeners,
    addEventListener(type, fn, opts) { listeners.push({ type, fn, opts }); },
    fire(type, ev) {
      listeners.filter((l) => l.type === type).forEach((l) => l.fn(Object.assign({ type }, ev)));
    },
  };
}

(async () => {
  section('1. a waiting deep link stands down once the user acts');
  {
    const fnSrc = K.sliceFn(BOOT_SRC, 'userActedSince');
    const doc = fakeListenerDoc();
    const ctx = vm.createContext({ document: doc });
    vm.runInContext(fnSrc + '\nthis.userActedSince = userActedSince;', ctx);
    const acted = ctx.userActedSince();
    ok('nothing done yet: the link may still act', acted() === false);
    doc.fire('pointerdown', { isTrusted: false });
    ok('a scripted event does not count as the user', acted() === false);
    doc.fire('pointerdown', { isTrusted: true });
    ok('a real click or tap stops it', acted() === true);
    const acted2 = ctx.userActedSince();
    doc.fire('keydown', { isTrusted: true });
    ok('a real key press stops it too', acted2() === true);
    ok('listens in the capture phase, once', doc.listeners.every((l) => l.opts && l.opts.capture === true && l.opts.once === true));

    // Both waiting branches check it after the wait, before goTo or the redirect.
    const editAt = BOOT_SRC.indexOf("} else if (editId && !estParam) {");
    const leadAt = BOOT_SRC.indexOf('} else if (leadDeepLinkId(urlParams)) {');
    const nextAt = BOOT_SRC.indexOf('} else if (estParam || leadParam) {');
    const branch = (a, b) => BOOT_SRC.slice(a, b);
    const guarded = (src) => {
      const w = src.indexOf('const _acted = userActedSince();');
      const c = src.indexOf('if (_acted()) return;');
      const g = src.indexOf("goTo('crm');");
      const r = src.indexOf("window.location.href = '/pro/customer.html?id=");
      return w > 0 && c > w && g > c && r > g;
    };
    ok('?edit= and ?tab=crm&lead= branches both check before they navigate',
      editAt > 0 && leadAt > editAt && nextAt > leadAt &&
      guarded(branch(editAt, leadAt)) && guarded(branch(leadAt, nextAt)));
  }

  section('2. no "Data not loaded" flash while a retry is pending');
  {
    function boot(state) {
      const dom = K.makeDom();
      const clock = K.fakeClock(Date.UTC(2026, 11, 13, 15));
      const ctx = {
        document: dom.document, navigator: { onLine: true, serviceWorker: undefined }, console,
        Date: clock.Date, setTimeout: clock.setTimeout, setInterval: clock.setInterval, clearTimeout: clock.clearTimeout, clearInterval: clock.clearInterval,
        matchMedia: () => ({ matches: false }), URL, location: { href: 'https://x.test/pro/dashboard.html' }, Promise,
      };
      ctx.window = ctx;
      Object.assign(ctx, state);
      vm.createContext(ctx);
      vm.runInContext(BANNER_SRC, ctx);
      const pill = () => dom.document.getElementById('nbd-load-status');
      const visible = () => { const b = pill(); return !!b && b.style.display === 'block' && b.style.opacity !== '0'; };
      return { clock, ctx, visible };
    }
    const err = { code: 'unavailable', message: 'transient' };
    const h = boot({ _leadsLoaded: false, _leads: [], _loadLeadsLastError: err, _loadLeadsRetryAttempt: 1, _loadLeadsExhausted: false });
    h.clock.tick(2000);
    ok('error + retry pending, inside the grace: no pill', !h.visible());
    h.ctx._loadLeadsLastError = null; h.ctx._leadsLoaded = true; h.ctx._leads = [{ id: 'a' }];
    h.clock.tick(1000);
    ok('the retry answers: still no pill', !h.visible());

    const x = boot({ _leadsLoaded: false, _leads: [], _loadLeadsLastError: err, _loadLeadsRetryAttempt: 3, _loadLeadsExhausted: true });
    x.clock.tick(1000);
    ok('retries used up: the pill shows at once', x.visible());

    const r = boot({ _leadsLoaded: false, _leads: [], _loadLeadsLastError: err, _loadLeadsRetryAttempt: 0, _loadLeadsExhausted: false });
    r.clock.tick(1000);
    ok('an error with no retry under way still shows at once', r.visible());

    const s = boot({ _leadsLoaded: false, _leads: [], _loadLeadsLastError: err, _loadLeadsRetryAttempt: 1, _loadLeadsExhausted: false });
    s.clock.tick(8000);
    ok('a retry that never answers shows the pill after the grace', s.visible());
  }

  section('3. one product editor at a time; Cancel closes it in one click');
  {
    const closeSrc = K.sliceFn(PL_SRC, 'closeModal');
    const openSrc = K.sliceFn(PL_SRC, 'openModal');
    const nodes = [];
    const mk = (id) => { const n = { id, removed: false, remove() { this.removed = true; } }; nodes.push(n); return n; };
    const document = {
      querySelectorAll(sel) { return sel === '#product-edit-modal' ? nodes.filter((n) => !n.removed && n.id === 'product-edit-modal') : []; },
      getElementById(id) { return nodes.find((n) => !n.removed && n.id === id) || null; },
    };
    const ctx = vm.createContext({ document, editingProduct: { id: 'x' } });
    vm.runInContext(closeSrc + '\nthis.closeModal = closeModal;', ctx);
    mk('product-edit-modal'); mk('product-edit-modal');
    ctx.closeModal();
    ok('closeModal removes every stacked editor', document.getElementById('product-edit-modal') === null);
    const body = openSrc.slice(openSrc.indexOf('{') + 1);
    const firstStmts = body.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('//')).slice(0, 3);
    ok('openModal closes any open editor before it builds one', firstStmts[1] === 'closeModal();', firstStmts.join(' | '));
  }

  section('6. the pipeline list says it is loading, not "No leads match"');
  {
    const renderSrc = K.sliceFn(LIST_SRC, 'render');
    const run = (win) => {
      const wrap = { innerHTML: '' };
      const ctx = vm.createContext({ document: { getElementById: (id) => (id === 'crmListWrap' ? wrap : null) }, _lastList: [] });
      ctx.window = Object.assign(ctx, win);
      vm.runInContext(renderSrc + '\nthis.render = render;', ctx);
      ctx.render([]);
      return wrap.innerHTML;
    };
    const loading = run({ _leadsLoaded: false, _leads: [] });
    ok('before the first read answers: "Loading leads…", not "No leads match"',
      loading.indexOf('Loading leads…') !== -1 && loading.indexOf('No leads match') === -1, loading);
    const failed = run({ _leadsLoaded: false, _leads: [], _loadLeadsLastError: { code: 'unavailable' } });
    ok('a failed read says "Not loaded yet"', failed.indexOf('Not loaded yet') !== -1, failed);
    const m = DASH_HTML.match(/<div class="page-sub">([^<]*)<\/div>/g) || [];
    ok('the Estimates header no longer says roofing only', m.length > 0 && m.every((t) => t.indexOf('All roofing estimates') === -1));
  }

  T.done();
})().catch((e) => { console.error(e); process.exitCode = 1; });

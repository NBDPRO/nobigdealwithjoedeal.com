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
 * driven in tests/job-templates.test.js against the real engine; section 4
 * & 7 below checks the prices Joe set for the reseal and guard reset items.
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
    s.clock.tick(13000);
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

  section('4 & 7. reseal and guard reset priced at Joe\'s numbers, each add-on its own line');
  {
    // The real engine, no cost book: the prices come from the template.
    const w = { console: { log() {}, warn() {}, error() {}, info() {} }, setTimeout, clearTimeout,
      document: { addEventListener() {}, querySelector() { return null; }, querySelectorAll() { return []; },
        getElementById() { return null; }, createElement() { return { style: {}, setAttribute() {}, appendChild() {} }; } },
      localStorage: { getItem() { return null; }, setItem() {} }, navigator: {} };
    w.window = w;
    vm.createContext(w);
    ['estimate-config', 'product-data', 'roofivent-catalog', 'estimate-labor-catalog', 'estimate-builder-v2',
      'estimate-catalog-xactimate', 'estimate-logic-engine', 'job-templates-data', 'job-templates']
      .forEach((f) => vm.runInContext(K.read('docs/pro/js/' + f + '.js'), w, { filename: f + '.js' }));
    const JT = w.JobTemplates;
    const res = (id, choices) => JT.resolveSelection([{ templateId: id, itemChoices: choices || {} }], {});
    const line = (r, name) => (r.lines || []).find((l) => l && l.name === name);
    const each = (l) => (l ? Math.round(Number(l.fixedRetail) * 100) / 100 : null);
    const ohp = (r) => 1 + Number(r.totals.overheadPct != null ? r.totals.overheadPct : 0.10) + Number(r.totals.profitPct != null ? r.totals.profitPct : 0.10);

    const base = res('jt_gr_reseal');
    const spot = line(base, 'Gutter seam & miter reseal');
    ok('reseal: $75 per spot, a customer price, priced with no cost book', each(spot) === 75 && JT.isUnpriced(spot) === false && spot.costUnset === true);
    ok('reseal: the line plus its O&P share is exactly $75 a spot', Math.abs(spot.retailPerUnit * ohp(base) - 75) < 1e-9, spot.retailPerUnit);
    ok('reseal: add-ons start at 0 and stay off the estimate', !(base.lines || []).some((l) => /^Reseal add-on/.test(l.name)));
    ok('reseal: $350 minimum', base.totals.minJobCharge === 350 || base.minJobCharge === 350, base.minJobCharge);
    const tpl = JT.get('jt_gr_reseal');
    const idx = (name) => tpl.items.findIndex((it) => it && it.custom && it.custom.name === name);
    const withAdds = res('jt_gr_reseal', {
      [idx('Reseal add-on: severe failure')]: { qty: 3 },
      [idx('Reseal add-on: extreme cleanup')]: { qty: 2 },
      [idx('Reseal add-on: 2-story height')]: { qty: 10 },
      [idx('Reseal add-on: 3-story height')]: { qty: 1 },
    });
    ok('reseal add-ons: severe +$50, cleanup +$35, 2-story +$25, 3-story +$50, each its own line with its count',
      each(line(withAdds, 'Reseal add-on: severe failure')) === 50 && line(withAdds, 'Reseal add-on: severe failure').quantity === 3 &&
      each(line(withAdds, 'Reseal add-on: extreme cleanup')) === 35 && line(withAdds, 'Reseal add-on: extreme cleanup').quantity === 2 &&
      each(line(withAdds, 'Reseal add-on: 2-story height')) === 25 && line(withAdds, 'Reseal add-on: 2-story height').quantity === 10 &&
      each(line(withAdds, 'Reseal add-on: 3-story height')) === 50 && line(withAdds, 'Reseal add-on: 3-story height').quantity === 1);
    const sum = (r) => (r.lines || []).reduce((n, l) => n + l.retailTotal, 0);
    ok('reseal add-ons: the lines add up to the subtotal (no hidden uplift)',
      Math.abs(sum(withAdds) - sum(base) - (3 * 50 + 2 * 35 + 10 * 25 + 1 * 50) / ohp(withAdds)) < 1e-6);
    // 2026-12-14: the $75 covers the labor and the $350 minimum the trip, so
    // trip, detail hour and end caps start at 0. They stay at their old
    // positions (index-keyed JT codes on saved estimates must still resolve).
    ok('reseal: no trip, detail-hour or end cap line by default',
      !(base.lines || []).some((l) => l && ['LAB MOB', 'LAB DTL-HR', 'GTR EC'].indexOf(l.code) !== -1));
    ok('reseal: the seam line keeps its place (JT GR_RESEAL-1)', idx('Gutter seam & miter reseal') === 1);
    ok('reseal: 10 spots come to $750, over the $350 floor', Math.abs(sum(base) * ohp(base) - 750) < 1e-6, sum(base) * ohp(base));
    const caps = res('jt_gr_reseal', { 2: { qty: 2 } });
    ok('reseal: the end cap line joins once it has a count', (caps.lines || []).some((l) => l && l.code === 'GTR EC' && l.quantity === 2));
    const typed = res('jt_gr_reseal', { 1: { unitPriceOverride: 60 } });
    ok('a typed $/unit still wins over the template price', line(typed, 'Gutter seam & miter reseal').fixedRetail === null);

    const g = res('jt_gr_guard_reset');
    const gl = line(g, 'Gutter guard / screen remove & reset');
    ok('guard reset: $4 per LF, 50 LF by default', each(gl) === 4 && gl.quantity === 50);
    ok('guard reset: the $4 covers the clean under the covers (no separate debris hours)', !(g.lines || []).some((l) => l && l.code === 'DSP DBR-H'));
    ok('guard reset: $350 minimum', g.minJobCharge === 350, g.minJobCharge);
    const gt = JT.get('jt_gr_guard_reset');
    const gi = (name) => gt.items.findIndex((it) => it && it.custom && it.custom.name === name);
    const names = ['New guard for damaged section: mesh', 'New guard for damaged section: slotted',
      'New guard for damaged section: micro-mesh', 'Guard reset add-on: extreme cleanup', 'Guard reset add-on: 2-story height'];
    const ch = {}; names.forEach((n) => { ch[gi(n)] = { qty: 10 }; });
    const ga = res('jt_gr_guard_reset', ch);
    ok('guard add-ons: mesh $6, slotted $8, micro-mesh $12, cleanup +$2, 2-story +$2 per LF',
      [6, 8, 12, 2, 2].every((p, k) => each(line(ga, names[k])) === p && line(ga, names[k]).unit === 'LF'));
    ok('guard add-ons start at 0 and stay off the estimate', names.every((n) => !line(g, n)));
  }

  T.done();
})().catch((e) => { console.error(e); process.exitCode = 1; });

/**
 * tests/estimate-scope-settings-glue-2026-12-10.test.js
 *
 * Settings > Company Profile > Estimate scope: the four boxes and the Save button.
 * estimate-scope-settings.js loads lazily, a few requests after Settings opens, so
 * the form can be filled, and Save pressed, before it arrives. Review of PR 3422
 * (2026-12-10) found that order erased the stored rates, sweep count and
 * not-included list behind a success toast.
 *
 * This suite runs the REAL code in that order: _cpPopulateFormFromProfile and
 * _saveCompanyProfileSettings cut out of dashboard-bootstrap.module.js, and the
 * whole of estimate-scope-settings.js, over a small fake page. Nothing here reads
 * source text; every check is on what the boxes show or what Save sends.
 *
 * Run: node tests/estimate-scope-settings-glue-2026-12-10.test.js
 */
'use strict';
const vm = require('vm');
const K = require('./lib/src-kit');
const T = K.suite('ESTIMATE SCOPE SETTINGS: the Company Profile boxes and Save, in every load order');
const { ok, section } = T;

const BOOT = K.read('docs/pro/js/dashboard-bootstrap.module.js');
const LAZY = K.read('docs/pro/js/estimate-scope-settings.js');
const IDS = ['cp_scope_sweepPasses', 'cp_scope_extraLayer', 'cp_scope_fascia', 'cp_scope_notIncluded'];
const STORED = () => ({ magneticSweepPasses: 3, changeOrderRates: { extraLayerPerSquareCents: 8500, fasciaPerLinearFootCents: 1400 }, notIncluded: ['Interior repairs.', 'Skylight replacement.'] });
const SHOWN = { cp_scope_sweepPasses: '3', cp_scope_extraLayer: '85', cp_scope_fascia: '14', cp_scope_notIncluded: 'Interior repairs.\nSkylight replacement.' };

/** A page with the four boxes, the real populate and Save from the bootstrap module, and a profile in memory. */
function world(opts) {
  const o = opts || {};
  const dom = K.makeDom();
  IDS.forEach((id) => { const el = dom.document.createElement('input'); el.setAttribute('id', id); el.value = ''; dom.document.body.appendChild(el); });
  const saved = [], toasts = [], listeners = {};
  const win = {
    document: dom.document, console: { log() {}, warn() {}, error() {} }, setTimeout, clearTimeout, location: { hostname: 'x' },
    addEventListener(t, f) { (listeners[t] = listeners[t] || []).push(f); },
    NBD_COMPANY_PROFILE_DEFAULTS: {},
    _companyProfileLoaded: o.loaded !== false,
    _companyProfile: o.loaded === false ? {} : { estimateScope: STORED() },
    _saveCompanyProfile: async (overrides) => { saved.push(JSON.parse(JSON.stringify(overrides))); },
    showToast: (m, k) => toasts.push([k, m]),
  };
  win.window = win;
  const ctx = vm.createContext(win);
  // The two real functions, with the rest of the form (every other field) stubbed out.
  vm.runInContext([
    'const _CP_LEGAL_FIELDS = [], _CP_MARKETING_FIELDS = [], _CP_LETTERHEAD_FIELDS = [];',
    'let _cpColorsTouched = false; function _cpWireColorInputs() {} function _cpAlertContactsWarning() {}',
    'function _cpReadFormToProfile() { return { tagline: "other field" }; }',
    K.sliceFn(BOOT, '_cpPopulateFormFromProfile', { unique: true }),
    K.sliceFn(BOOT, '_saveCompanyProfileSettings', { unique: true }),
    'this.__populate = _cpPopulateFormFromProfile; this.__save = _saveCompanyProfileSettings;',
  ].join('\n'), ctx);
  const box = (id) => dom.document.getElementById(id);
  return {
    win, saved, toasts,
    populate: (p) => win.__populate(p === undefined ? win._companyProfile : p),
    save: () => win.__save(),
    helperArrives: () => vm.runInContext(LAZY, ctx),
    boxes: () => IDS.reduce((a, id) => { a[id] = box(id).value; return a; }, {}),
    type: (id, v) => { box(id).value = v; },
    // The server's copy lands (company-profile.js): the profile is in memory, the flag is set, the event fires.
    profileLands: () => { win._companyProfile = { estimateScope: STORED() }; win._companyProfileLoaded = true; (listeners['nbd:company-profile-loaded'] || []).forEach((f) => f({ type: 'nbd:company-profile-loaded' })); },
  };
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// Save kept the stored settings: it sent none of them, or it sent the same values back. Never a null.
const kept = (sent) => !!sent && (sent.estimateScope === undefined || same(sent.estimateScope, STORED()));

(async () => {
  section('the form is filled before the helper arrives (the reviewed race)');
  {
    const w = world();
    w.populate();
    ok('gate: the helper really was absent when the form was filled', typeof w.win._estimateScopeToForm !== 'function');
    w.helperArrives();
    ok('the boxes fill with the stored values when the helper arrives', same(w.boxes(), SHOWN), JSON.stringify(w.boxes()));
    await w.save();
    ok('Save went through once', w.saved.length === 1, JSON.stringify(w.toasts));
    ok('Save keeps the stored rates, sweep count and not-included list (no nulls)', kept(w.saved[0]), JSON.stringify(w.saved[0]));
    ok('...and the rest of the form still saves', w.saved[0] && w.saved[0].tagline === 'other field');
  }

  section('the helper never arrives');
  {
    const w = world();
    w.populate();
    await w.save();
    ok('Save writes nothing for the scope fields and still saves the rest', w.saved.length === 1 && !('estimateScope' in w.saved[0]) && w.saved[0].tagline === 'other field', JSON.stringify(w.saved));
  }

  section('the usual order: helper first, then the form');
  {
    const w = world();
    w.helperArrives();
    w.populate();
    ok('the boxes show the stored values', same(w.boxes(), SHOWN), JSON.stringify(w.boxes()));
    await w.save();
    ok('an untouched Save keeps them', kept(w.saved[0]), JSON.stringify(w.saved[0]));
    w.type('cp_scope_fascia', '');
    await w.save();
    const es = w.saved[1] && w.saved[1].estimateScope;
    ok('emptying a box that showed a value clears that one value and keeps the others',
      !!es && es.changeOrderRates.fasciaPerLinearFootCents === null && es.changeOrderRates.extraLayerPerSquareCents === 8500 && es.magneticSweepPasses === 3 && same(es.notIncluded, STORED().notIncluded), JSON.stringify(w.saved[1]));
    w.populate(w.win.NBD_COMPANY_PROFILE_DEFAULTS);   // what Reset to Defaults does
    ok('Reset to Defaults empties the boxes', IDS.every((id) => w.boxes()[id] === ''), JSON.stringify(w.boxes()));
    await w.save();
    const cleared = w.saved[2] && w.saved[2].estimateScope;
    ok('...and Save after a reset clears the stored values, as it did before', !!cleared && cleared.magneticSweepPasses === null && cleared.notIncluded === null && cleared.changeOrderRates.extraLayerPerSquareCents === null, JSON.stringify(w.saved[2]));
  }

  section('the helper is here but the company profile has not loaded from the server yet');
  {
    const w = world({ loaded: false });
    w.helperArrives();
    w.populate();
    ok('the boxes are blank (nothing is known yet)', IDS.every((id) => w.boxes()[id] === ''));
    w.type('cp_scope_fascia', '9.75');
    await w.save();
    ok('a typed rate is saved, and no blank box erases a value this form never showed',
      w.saved.length === 1 && same(w.saved[0].estimateScope, { changeOrderRates: { fasciaPerLinearFootCents: 975 } }), JSON.stringify(w.saved[0]));
    w.profileLands();
    const b = w.boxes();
    ok('when the profile lands, the untouched boxes fill and the typed one is left alone',
      b.cp_scope_sweepPasses === '3' && b.cp_scope_extraLayer === '85' && b.cp_scope_notIncluded === SHOWN.cp_scope_notIncluded && b.cp_scope_fascia === '9.75', JSON.stringify(b));
    await w.save();
    const es = w.saved[1] && w.saved[1].estimateScope;
    ok('Save then sends what the boxes show', !!es && es.magneticSweepPasses === 3 && es.changeOrderRates.extraLayerPerSquareCents === 8500 && es.changeOrderRates.fasciaPerLinearFootCents === 975, JSON.stringify(w.saved[1]));
  }

  section('typing before the helper arrives');
  {
    const w = world();
    w.populate();
    w.type('cp_scope_extraLayer', '90');
    w.helperArrives();
    const b = w.boxes();
    ok('the typed box is kept and the others fill', b.cp_scope_extraLayer === '90' && b.cp_scope_sweepPasses === '3' && b.cp_scope_fascia === '14', JSON.stringify(b));
    await w.save();
    const es = w.saved[0] && w.saved[0].estimateScope;
    ok('Save sends the typed rate and keeps the rest', !!es && es.changeOrderRates.extraLayerPerSquareCents === 9000 && es.changeOrderRates.fasciaPerLinearFootCents === 1400 && es.magneticSweepPasses === 3, JSON.stringify(w.saved[0]));
  }

  section('the whole form is filled again over a typed value (Reload, Reset, the tab reopened)');
  {
    const w = world();
    w.helperArrives();
    w.populate();
    w.type('cp_scope_fascia', '99');
    w.type('cp_scope_notIncluded', 'Something typed.');
    w.populate();   // the bootstrap module fills the whole form from the profile again
    ok('every box shows the stored value again, the typed ones too', same(w.boxes(), SHOWN), JSON.stringify(w.boxes()));
    await w.save();
    ok('...and Save then keeps the stored values, not what was typed before the refill', w.saved.length === 1 && kept(w.saved[0]), JSON.stringify(w.saved[0]));
    w.type('cp_scope_fascia', '99');
    w.populate(w.win.NBD_COMPANY_PROFILE_DEFAULTS);   // Reset to Defaults over a typed value
    ok('Reset to Defaults empties a box that was typed in', IDS.every((id) => w.boxes()[id] === ''), JSON.stringify(w.boxes()));
  }

  section('a bad value stops the whole save');
  {
    const w = world();
    w.helperArrives();
    w.populate();
    w.type('cp_scope_extraLayer', 'abc');
    await w.save();
    ok('nothing is written and the person is told why', w.saved.length === 0 && w.toasts.some((t) => t[0] === 'error' && /Extra layer/.test(t[1])), JSON.stringify(w.toasts));
  }

  T.done();
})().catch((e) => { console.error(e); process.exit(1); });

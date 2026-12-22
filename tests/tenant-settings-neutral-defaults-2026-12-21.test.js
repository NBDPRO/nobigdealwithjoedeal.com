/**
 * tests/tenant-settings-neutral-defaults-2026-12-21.test.js — J-006 sweep SWP-007.
 *
 * A new contractor's Settings → Company Profile opened full of NBD's own
 * marketing and NBD-named clauses (the profile is NBD's defaults deep-merged
 * under the tenant's values). For a company that is not the platform tenant,
 * a field still equal to NBD's default now shows blank (the standard wording,
 * resolved for that company, as its placeholder), and a blank box saves
 * nothing. NBD, and a page with no tenant rules, keep the old behaviour.
 *
 * Runs the real _cpPopulateFormFromProfile / _cpStripDefaults out of
 * dashboard-bootstrap.module.js over a small fake page.
 * Run: node tests/tenant-settings-neutral-defaults-2026-12-21.test.js
 */
'use strict';
const vm = require('vm');
const K = require('./lib/src-kit');

let passed = 0, failed = 0;
function ok(name, cond) { if (cond) { passed++; console.log('  ✓ ' + name); } else { failed++; console.log('  ✗ ' + name); } }

const BOOT = K.read('docs/pro/js/dashboard-bootstrap.module.js');
const DEFAULTS = {
  tagline: 'No Big Deal — We\'ve Got You Covered',
  changeOrderClause: 'NBD reserves the right to stop work.',
  financePartner: 'Acorn Finance',
  services: [{ icon: 'R', name: 'Roofing', desc: 'NBD roofs' }],
  valueProps: [{ icon: 'P', title: 'The NBD Pledge', desc: 'x' }],
};
const FIELDS = ['tagline', 'changeOrderClause', 'financePartner'];

function world(platform, stored) {
  const dom = K.makeDom();
  const ids = ['cp_tagline', 'cp_changeOrderClause', 'cp_financePartner', 'cp_svc0_icon', 'cp_svc0_name', 'cp_svc0_desc', 'cp_vp0_icon', 'cp_vp0_title', 'cp_vp0_desc'];
  ids.forEach((id) => { const el = dom.document.createElement('input'); el.setAttribute('id', id); el.value = ''; dom.document.body.appendChild(el); });
  const merged = Object.assign({}, DEFAULTS, stored || {});
  const win = {
    document: dom.document, console: { log() {}, warn() {}, error() {} },
    NBD_COMPANY_PROFILE_DEFAULTS: DEFAULTS, _companyProfile: merged,
    _legal: () => Object.assign({}, merged, { changeOrderClause: 'Acme Roofing reserves the right to stop work.', tagline: '', financePartner: '' }),
  };
  if (platform !== null) win.NBDTenantRules = { isPlatformTenant: () => platform };
  win.window = win;
  const ctx = vm.createContext(win);
  vm.runInContext([
    'const _CP_LEGAL_FIELDS = ["changeOrderClause"], _CP_MARKETING_FIELDS = ["tagline","financePartner"], _CP_LETTERHEAD_FIELDS = [];',
    'let _cpColorsTouched = false; function _cpWireColorInputs() {} function _cpAlertContactsWarning() {}',
    K.sliceFn(BOOT, '_cpNeutralForm', { unique: true }),
    K.sliceFn(BOOT, '_cpStillDefault', { unique: true }),
    K.sliceFn(BOOT, '_cpStripDefaults', { unique: true }),
    K.sliceFn(BOOT, '_cpPopulateFormFromProfile', { unique: true }),
    'this.__populate = _cpPopulateFormFromProfile; this.__strip = _cpStripDefaults;',
  ].join('\n'), ctx);
  const box = (id) => dom.document.getElementById(id);
  return { win, box, populate: () => win.__populate(merged), strip: (out) => win.__strip(out, DEFAULTS) };
}

console.log('\nSWP-007 — another company does not see NBD\'s text as its own');
let w = world(false);
w.populate();
ok('tagline, clause and finance partner show blank', FIELDS.every((k) => w.box('cp_' + k).value === ''));
ok('the clause placeholder is the wording as it prints for this company',
  w.box('cp_changeOrderClause').placeholder === 'Acme Roofing reserves the right to stop work.');
ok('NBD\'s service and value-prop rows are not shown', w.box('cp_svc0_name').value === '' && w.box('cp_vp0_title').value === '');
const out = w.strip({ tagline: '', changeOrderClause: '', financePartner: '', services: [], valueProps: [] });
ok('Save with the boxes left blank writes none of those fields', Object.keys(out).length === 0, JSON.stringify(out));
const typed = w.strip({ tagline: 'Acme — roofs done right', changeOrderClause: '', financePartner: '', services: [], valueProps: [] });
ok('a typed tagline is saved', typed.tagline === 'Acme — roofs done right' && Object.keys(typed).length === 1);

w = world(false, { tagline: 'Acme says hi' });
w.populate();
ok('a company\'s own saved tagline still shows', w.box('cp_tagline').value === 'Acme says hi');

w = world(true);
w.populate();
ok('NBD (platform tenant): its own values show as before',
  w.box('cp_tagline').value === DEFAULTS.tagline && w.box('cp_svc0_name').value === 'Roofing');
w = world(null);
w.populate();
ok('no tenant rules on the page: old behaviour', w.box('cp_financePartner').value === 'Acorn Finance');

// ── SWP-007 item 1 (Lincoln, 2026-12-21): generated documents ─────────────
// company-profile.js _legal(): a signed-in company with no brand.legalName looked like NBD by brand and got NBD's
// own marketing defaults. The real file, run in a sandbox.
console.log('\nSWP-007 — documents of a company with no legal name');
function profileWorld(ident) {
  const store = {};
  const ls = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } };
  const win = Object.assign({ addEventListener() {}, removeEventListener() {}, localStorage: ls }, ident || {});
  win.window = win;
  vm.runInNewContext(K.read('docs/pro/js/company-profile.js'), { window: win, localStorage: ls, console: { log() {}, warn() {}, error() {} }, setTimeout, clearTimeout, Date, Math, JSON }, { filename: 'company-profile.js' });
  win._companyProfile = win.NBD_COMPANY_PROFILE_DEFAULTS;
  return win;
}
const OWNER = '1phDvAVXHSg82wDLegAbQFq14Ci1';
const nbdDefaults = profileWorld().NBD_COMPANY_PROFILE_DEFAULTS;
const nbdHasPledge = JSON.stringify(nbdDefaults.valueProps || []).indexOf('20 years') !== -1;
ok('control: NBD defaults carry the "up to 20 years" Pledge', nbdHasPledge);
const stranger = profileWorld({ _user: { uid: 'acme1' }, _userClaims: { companyId: 'acme1' } })._legal();
ok('a signed-in company with no legal name gets no NBD value props or services', Array.isArray(stranger.valueProps) && stranger.valueProps.length === 0 && Array.isArray(stranger.services) && stranger.services.length === 0);
ok('...nor NBD\'s Kentucky cancellation statute', stranger.cancellationStatute === '');
const nbd = profileWorld({ _user: { uid: OWNER }, _userClaims: { companyId: OWNER, owner: true, role: 'admin' } })._legal();
ok('NBD itself keeps its own defaults (byte-identical)', JSON.stringify(nbd.valueProps) === JSON.stringify(nbdDefaults.valueProps));
const preAuth = profileWorld()._legal();
ok('before sign-in nothing changes (NBD defaults)', JSON.stringify(preAuth.valueProps) === JSON.stringify(nbdDefaults.valueProps));

// ── SWP-007 brand resolver (Lincoln, 2026-12-22): _brand() for the same company ──
console.log('\nSWP-007 — the brand of a company with no legal name');
const ACME = { _user: { uid: 'acme1' }, _userClaims: { companyId: 'acme1' } };
const acmeWin = profileWorld(ACME);
const acmeBrand = acmeWin._brand();
const acmeText = JSON.stringify(acmeBrand);
const nbdBrand = nbdDefaults.brand;
ok('a signed-in company with no legal name gets no NBD name, phone, email or tagline',
  acmeText.indexOf('No Big Deal') === -1 && acmeBrand.contact.phone === '' && acmeBrand.contact.email === '' && acmeBrand.tagline === '', acmeText);
acmeWin.NBD_LOGO_DATA_URI = 'data:image/png;base64,NBD';
ok('...and no NBD logo', acmeWin._brandLogoSrc() !== acmeWin.NBD_LOGO_DATA_URI);
ok('NBD and the page before sign-in keep NBD\'s brand (same object)',
  profileWorld({ _user: { uid: OWNER }, _userClaims: { companyId: OWNER } })._brand() === nbdBrand || JSON.stringify(profileWorld({ _user: { uid: OWNER }, _userClaims: { companyId: OWNER } })._brand()) === JSON.stringify(nbdBrand));
ok('before sign-in _brand() is NBD\'s', JSON.stringify(profileWorld()._brand()) === JSON.stringify(nbdBrand));
// The two renderers Lincoln named read _brand(): run their BRAND block against it.
function rendererBrand(file, brand) {
  const src = K.read(file);
  const a = src.indexOf('  function _isNbdBrand(b)'), b = src.indexOf('\n  };', a);
  const win = { _brand: () => brand };
  return vm.runInNewContext('var window = this.win; function _brandRaw() { return window._brand() || {}; }\n' + src.slice(a, b + 5) + '\n({ name: BRAND.name, phone: BRAND.phone, email: BRAND.email, website: BRAND.website });', { win });
}
['docs/pro/js/inspection-report-engine.js', 'docs/pro/js/customer-portal.js'].forEach((file) => {
  const r = rendererBrand(file, acmeBrand);
  ok(file.split('/').pop() + ': no NBD name, phone, email or site for that company', JSON.stringify(r).indexOf('No Big Deal') === -1 && JSON.stringify(r).indexOf('nobigdeal') === -1 && r.phone === '', JSON.stringify(r));
  const n = rendererBrand(file, nbdBrand);
  ok(file.split('/').pop() + ': NBD unchanged', n.name === 'No Big Deal Home Solutions' && n.phone === '(859) 420-7382');
});

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) process.exit(1);

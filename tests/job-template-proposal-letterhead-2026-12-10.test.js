/**
 * tests/job-template-proposal-letterhead-2026-12-10.test.js
 *
 * The Job Templates proposal preview is white paper. Its letterhead logo used
 * to be picked "brand.logoUrl first", and company-profile.js always hands NBD a
 * default brand.logoUrl: the SITE lockup (nbd-logo.png), white lettering for
 * dark headers. On paper "NO BIG" vanished and only "DEAL / Home Solutions"
 * showed (review of PR 3423, 2026-12-10: the first fix added the right file but
 * behind the same logoUrl-first check, so NBD never reached it).
 *
 * The rule is the document generator's (document-generator.js _logoSrc):
 * decide NBD FIRST. NBD prints its navy print logo; another company prints its
 * own logo, or none. Never NBD's on someone else's paper.
 *
 * Everything runs the REAL files in a vm sandbox on a fake DOM: the real
 * company-profile.js defaults, the real estimate stack, the real
 * job-templates-ui.js driven through its own click delegate, and the real
 * document-generator.js as the reference for each brand.
 *
 *   1. NBD, as the page loads it (logo asset first in the estimates bundle)
 *   2. NBD when the logo asset script did not load
 *   3. NBD with a logoUrl stored on its own profile
 *   4. no company-profile.js at all
 *   5. a company with its own logo
 *   6. a company with no logo
 *   7. the paper fonts are asked for once, when a proposal is first painted
 *
 * Run: node tests/job-template-proposal-letterhead-2026-12-10.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { parseTags } = require('./lib/src-kit');

const ROOT = path.resolve(__dirname, '..');

let passed = 0, failed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail !== undefined ? '\n      ' + String(detail).slice(0, 300) : '')); }
}
function section(name) { console.log('\n' + name); }
const short = (s) => (s == null ? String(s) : (String(s).length > 90 ? String(s).slice(0, 60) + '… (' + String(s).length + ' chars)' : String(s)));

// ── Sandbox: a fake DOM that knows the ids the Job Templates modal reads ──
const DOM_IDS = ['jtModal', 'jtModalBody', 'jtModalFoot', 'jtStepLbl', 'jtEstName', 'jtLeadSel', 'jtRunTotal'];
const ORIGIN = 'https://crm.example.test';
function makeEnv() {
  const byId = {};
  const listeners = {};
  function el(tag) {
    const classes = new Set();
    return {
      tagName: String(tag || 'div').toUpperCase(), id: '', innerHTML: '', textContent: '', value: '',
      style: {}, dataset: {}, disabled: false, firstChild: null, children: [],
      classList: {
        add(c) { classes.add(c); }, remove(c) { classes.delete(c); }, contains(c) { return classes.has(c); },
        toggle(c, on) { if (on === undefined ? !classes.has(c) : on) classes.add(c); else classes.delete(c); },
      },
      appendChild(ch) { this.children.push(ch); if (ch && ch.id) byId[ch.id] = ch; return ch; },
      setAttribute() {}, getAttribute() { return null; }, addEventListener() {}, removeEventListener() {},
      querySelector() { return null; }, querySelectorAll() { return []; }, closest() { return null; },
      focus() {}, setSelectionRange() {}, remove() {},
    };
  }
  const document = {
    head: el('head'), body: el('body'),
    createElement: el,
    getElementById(id) {
      if (byId[id]) return byId[id];
      if (DOM_IDS.indexOf(id) === -1) return null;
      const e = el('div'); e.id = id; byId[id] = e; return e;
    },
    querySelector() { return null; }, querySelectorAll() { return []; },
    addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
    removeEventListener() {},
  };
  const store = {};
  const localStorage = {
    getItem(k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
    setItem(k, v) { store[k] = String(v); }, removeItem(k) { delete store[k]; },
  };
  const win = { localStorage, document, location: { origin: ORIGIN }, addEventListener() {}, removeEventListener() {} };
  win.window = win;
  const sandbox = {
    window: win, document, localStorage, navigator: { userAgent: 'node' },
    console: { log() {}, warn() {}, error() {}, info() {}, debug() {} },
    setTimeout, clearTimeout, setInterval, clearInterval, Date, Math, JSON, Promise,
    CSS: { escape: (s) => String(s) }, location: win.location,
  };
  vm.createContext(sandbox);
  return { win, sandbox, byId, listeners, document };
}
function load(env, rel) {
  vm.runInContext(fs.readFileSync(path.join(ROOT, rel), 'utf8'), env.sandbox, { filename: path.basename(rel) });
}

const LOGO_ASSET = 'docs/pro/js/nbd-logo-asset.js';
const PROFILE = 'docs/pro/js/company-profile.js';
const DOCGEN = 'docs/pro/js/document-generator.js';
// The estimate engine and the Job Templates stack, in the order the lazy
// "estimates" bundle loads them (script-loader.js).
const ENGINE = [
  'docs/pro/js/estimate-config.js',
  'docs/pro/js/product-data.js',
  'docs/pro/js/roofivent-catalog.js',
  'docs/pro/js/estimate-labor-catalog.js',
  'docs/pro/js/estimate-builder-v2.js',
  'docs/pro/js/estimate-catalog-xactimate.js',
  'docs/pro/js/estimate-logic-engine.js',
  'docs/pro/js/job-templates-data.js',
  'docs/pro/js/job-templates.js',
  'docs/pro/js/customer-estimate-rows.js',
  'docs/pro/js/job-templates-ui.js',
];

/**
 * opts.profile false → the page has no company-profile.js
 * opts.asset   false → nbd-logo-asset.js did not load
 * opts.brand         → saved as this company's companyProfile.brand
 */
async function stack(opts) {
  const o = opts || {};
  const env = makeEnv();
  if (o.profile !== false) load(env, PROFILE);       // eager on dashboard.html / customer.html
  if (o.asset !== false) load(env, LOGO_ASSET);      // first in the estimates bundle
  load(env, DOCGEN);                                 // the reference: NBDDocGen._logoSrc()
  ENGINE.forEach((f) => load(env, f));
  if (o.brand) await env.win._saveCompanyProfile({ brand: o.brand });
  const click = (action, id) => env.listeners.click.forEach((fn) => fn({
    target: { closest: () => ({ tagName: 'BUTTON', dataset: { jtAction: action, id: id } }) },
  }));
  const tpls = env.win.NBD_JOB_TEMPLATES || [];
  const tpl = tpls.find((t) => t.id === 'jt_rr_shingle_5') || tpls[0];
  env.fontLinks = () => env.document.head.children.filter((c) => c.tagName === 'LINK');
  env.click = click;
  env.tplId = tpl && tpl.id;
  // Pick a template, land on the build screen, then open the proposal.
  click('quick-use', env.tplId);
  env.linksBeforePreview = env.fontLinks().length;
  click('go-preview');
  const doc = parseTags('<div>' + (env.byId.jtModalBody ? env.byId.jtModalBody.innerHTML : '') + '</div>');
  env.prop = doc.$('.jt-prop');
  env.imgs = env.prop ? env.prop.$$('img') : [];
  env.logo = env.imgs.length ? env.imgs[0].attr('src') : '';
  env.docLogo = env.win.NBDDocGen._logoSrc();
  return env;
}

const LIGHT_BG = '/assets/images/nbd-logo-light-bg.png';
const SITE_LOCKUP = /nbd-logo\.png/; // white lettering, for dark headers only

(async () => {
  // ════════════════════════════════════════════════════════════════════
  section('1. NBD, as the page loads it (company-profile.js defaults + the logo asset)');
  // ════════════════════════════════════════════════════════════════════
  {
    const env = await stack();
    const w = env.win;
    ok('the proposal rendered', !!env.prop, 'no .jt-prop in the modal body');
    ok('precondition: NBD\'s default brand carries a logoUrl (the trap a "logoUrl first" picker falls into)',
      typeof w._brand === 'function' && !!w._brand().logoUrl);
    ok('the letterhead has one logo image', env.imgs.length === 1 && env.imgs[0].classes.indexOf('jt-prop-logo') !== -1,
      env.imgs.length + ' img');
    ok('it is NOT the white-lettered site lockup', !SITE_LOCKUP.test(env.logo), short(env.logo));
    ok('it is the navy print logo from nbd-logo-asset.js', !!w.NBD_LOGO_DATA_URI && env.logo === w.NBD_LOGO_DATA_URI, short(env.logo));
    ok('same logo the document generator prints for this brand', env.logo === env.docLogo, short(env.logo) + ' vs ' + short(env.docLogo));
    const name = env.prop && env.prop.$('.jt-prop-co-sm');
    // 2026-12-14 (J-021): the paper prints the entity name (brand.entityName), not the d/b/a.
    ok('the legal name still prints under the logo', !!name && name.text.trim() === 'No Big Deal Solutions LLC', name && name.text);
  }

  // ════════════════════════════════════════════════════════════════════
  section('2. NBD when the logo asset script did not load');
  // ════════════════════════════════════════════════════════════════════
  {
    const env = await stack({ asset: false });
    ok('falls back to the navy light-background file', env.logo === LIGHT_BG, short(env.logo));
    ok('that file ships under docs/', fs.existsSync(path.join(ROOT, 'docs', LIGHT_BG)));
    ok('same file the document generator falls back to', env.docLogo === ORIGIN + env.logo, short(env.docLogo));
  }

  // ════════════════════════════════════════════════════════════════════
  section('3. NBD with a logoUrl stored on its own profile');
  // ════════════════════════════════════════════════════════════════════
  {
    const env = await stack({ brand: { logoUrl: 'https://nobigdealwithjoedeal.com/assets/images/nbd-logo.png' } });
    ok('still the navy print logo, not the stored site lockup', env.logo === env.win.NBD_LOGO_DATA_URI, short(env.logo));
    ok('same as the document generator', env.logo === env.docLogo, short(env.docLogo));
  }

  // ════════════════════════════════════════════════════════════════════
  section('4. No company-profile.js on the page');
  // ════════════════════════════════════════════════════════════════════
  {
    const env = await stack({ profile: false, asset: false });
    ok('an unknown brand is NBD: the navy file, never the site lockup', env.logo === LIGHT_BG, short(env.logo));
  }

  // ════════════════════════════════════════════════════════════════════
  section('5. A company with its own logo');
  // ════════════════════════════════════════════════════════════════════
  {
    const OWN = 'https://firebasestorage.googleapis.com/v0/b/example.appspot.com/o/acme-logo.png?alt=media';
    const env = await stack({ brand: { legalName: 'Acme Roofing & Restoration LLC', logoUrl: OWN } });
    ok('prints its own logo, as supplied', env.imgs.length === 1 && env.logo === OWN, short(env.logo));
    ok('the image is named for that company', env.imgs.length === 1 && env.imgs[0].attr('alt') === 'Acme Roofing & Restoration LLC',
      env.imgs[0] && env.imgs[0].attr('alt'));
    ok('same as the document generator', env.logo === env.docLogo, short(env.docLogo));
  }

  // ════════════════════════════════════════════════════════════════════
  section('6. A company with no logo');
  // ════════════════════════════════════════════════════════════════════
  {
    const env = await stack({ brand: { legalName: 'Acme Roofing & Restoration LLC' } });
    const w = env.win;
    ok('precondition: NBD\'s logo asset is loaded on the page', !!w.NBD_LOGO_DATA_URI);
    ok('prints no logo image at all', !!env.prop && env.imgs.length === 0, env.imgs.length + ' img: ' + short(env.logo));
    ok('nothing of NBD\'s logo is on its paper', !!env.prop && env.prop.html.indexOf('nbd-logo') === -1
      && env.prop.html.indexOf(w.NBD_LOGO_DATA_URI) === -1);
    const mast = env.prop && env.prop.$('.jt-prop-co');
    ok('its legal name is the masthead', !!mast && mast.text.trim() === 'Acme Roofing & Restoration LLC', mast && mast.text);
    ok('same as the document generator (no logo)', env.docLogo === '' && env.logo === '', short(env.docLogo));
  }

  // ════════════════════════════════════════════════════════════════════
  section('7. The paper fonts (Montserrat headings, Lato body)');
  // ════════════════════════════════════════════════════════════════════
  {
    const env = await stack();
    const links = env.fontLinks();
    ok('not asked for before a proposal is painted', env.linksBeforePreview === 0, env.linksBeforePreview + ' link(s)');
    ok('one stylesheet link once the proposal is painted', links.length === 1 && links[0].rel === 'stylesheet', links.length + ' link(s)');
    const href = links.length ? String(links[0].href) : '';
    ok('it asks Google Fonts for Montserrat and Lato', /^https:\/\/fonts\.googleapis\.com\/css2\?/.test(href) && /family=Montserrat:/.test(href) && /family=Lato:/.test(href), href);
    // The same sheet a generated customer document links, so the preview and
    // the document share one cached download and one look.
    const docgenSrc = fs.readFileSync(path.join(ROOT, DOCGEN), 'utf8');
    ok('the same sheet document-generator.js links in a customer document', !!href && docgenSrc.indexOf('<link href="' + href + '" rel="stylesheet">') !== -1, href);
    env.click('back-to-preconfirm');
    env.click('go-preview');
    ok('painting the proposal again does not add a second link', env.fontLinks().length === 1, env.fontLinks().length + ' link(s)');
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('FAILED: ' + fails.join(' | ')); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });

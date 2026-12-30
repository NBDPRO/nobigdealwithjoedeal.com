/**
 * J-111 (Joe, 2026-12-29): NBD's yearly visit on an Elite or Beyond roof reads
 * "annual courtesy Roof Check" in contracts, estimates and warranties. Words
 * only; siding keeps "inspection" and no other company's promise changes.
 */
'use strict';
const path = require('path'), fs = require('fs'), vm = require('vm');
const ROOT = path.join(__dirname, '..');
let passed = 0, failed = 0;
const ok = (n, c, x) => { if (c) { passed++; console.log('  ✓ ' + n); } else { failed++; console.log('  ✗ ' + n + (x === undefined ? '' : '  → ' + JSON.stringify(x))); } };
const NBD = require('../functions/zelle-contact').NBD_OWNER_UID;

(async () => {
  console.log('warranties');
  const load = (nbd, saved) => {
    const w = { _userClaims: { companyId: nbd ? NBD : 'co_other' }, _isNbdPlatformTenant: () => nbd, addEventListener() {} };
    if (saved) w._companyProfile = { businessRules: { tiers: { warranty: saved } } };
    const sb = { window: w, console, globalThis: w }; vm.createContext(sb);
    for (const f of ['estimate-config.js', 'tenant-rules.js']) vm.runInContext(fs.readFileSync(path.join(ROOT, 'docs/pro/js', f), 'utf8'), sb);
    return w.NBD_ESTIMATE_CONFIG;
  };
  const cfg = load(true);
  ok('Elite and Beyond promise the same yearly visit, by its new name', ['best', 'beyond'].every((k) => /20-year/.test(cfg.tierWarrantyText(k, true)) && /; annual courtesy Roof Check included/.test(cfg.tierWarrantyText(k, true)) && !/inspection/i.test(cfg.tierWarrantyText(k, true) + cfg.tierWarrantyBlurb(k, true))), cfg.tierWarrantyText('best', true));
  ok('no other package gained or lost it', ['economy', 'good', 'better'].every((k) => !/Roof Check|inspection/i.test(cfg.tierWarrantyText(k, true))));
  const old = cfg.tierWarrantyText('best', true).replace('Roof Check', 'inspection');
  ok("NBD's saved copy of the old sentence follows the new wording", /inspection/.test(old) && load(true, { best: old }).tierWarrantyText('best') === cfg.tierWarrantyText('best', true));
  ok("another company's saved sentence stays exactly as it saved it", load(false, { best: old }).tierWarrantyText('best') === old);
  // Siding Elite keeping "annual courtesy inspection" is siding-warranty-by-package-2026-10-15.

  console.log('certificate PDF');
  const Handlebars = require('../functions/node_modules/handlebars');
  const R = require('../functions/render-pdf'); R._registerPartialsOnce(); R._registerHelpersOnce();
  const tpl = Handlebars.compile(fs.readFileSync(path.join(ROOT, 'functions/print/templates/warranty.hbs'), 'utf8'));
  const cert = (productWord, isNbd) => tpl({ isElite: true, productWord, company: { isNbd, footerName: 'X' } });
  ok('roof certificate names the Roof Check, siding keeps inspection', /Annual courtesy Roof Check included/.test(cert('materials', true)) && /Annual courtesy inspection included/.test(cert('siding', true)));
  ok("another company's certificate promises neither", !/Annual courtesy/.test(cert('materials', false)));

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });

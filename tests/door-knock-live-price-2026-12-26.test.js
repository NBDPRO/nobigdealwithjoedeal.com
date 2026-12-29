'use strict';
/**
 * door-knock-live-price-2026-12-26.test.js (J-066, Joe "Update it")
 *
 * The door knocking tool turns a paid roof measurement into an "Est. job"
 * figure. It used the price built into the code, so it stayed behind when the
 * company changed its price in Settings. Every price below is made up.
 *
 *   node tests/door-knock-live-price-2026-12-26.test.js
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const SRC = fs.readFileSync(path.join(__dirname, '..', 'docs/pro/js/d2d-tracker-core-2026b.js'), 'utf8').replace(/\r\n/g, '\n');
let pass = 0, fail = 0;
function ok(name, cond, got) {
  if (cond) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name + (got === undefined ? '' : '\n      got: ' + JSON.stringify(got))); }
}
const start = SRC.indexOf('  // The company\'s own Preferred price per square');
const from = start !== -1 ? start : SRC.indexOf('  function renderMeasurement(');
const code = SRC.slice(from, SRC.indexOf('  async function orderRoofReport('));

// 20 squares once the 1.17 waste is in.
const MEAS = { rawSqft: 2000 / 1.17, pitch: '6/12' };
const BUILT_IN = 210;
async function shown(o) {
  const box = { innerHTML: '' };
  const win = Object.assign({
    _db: {}, doc: () => ({}), NBD_ESTIMATE_CONFIG: { TIER_RATES: { better: BUILT_IN } },
    getDoc: async () => ({ exists: () => true, data: () => ({ status: 'ready', measurements: MEAS }) }),
  }, o);
  const sb = { window: win, document: { getElementById: () => null }, setTimeout, console, Math, Number, String, box };
  sb.esc = sb.escapeHtml = String;
  vm.createContext(sb);
  vm.runInContext(code + '\npollMeasurement("job", "knock", box);', sb);
  await new Promise((r) => setTimeout(r, 20));
  const m = /Est\. job<\/span><span class="d2d-pi-v">\$([\d,]+)/.exec(box.innerHTML);
  return { price: m ? Number(m[1].replace(/,/g, '')) : null, html: box.innerHTML };
}
const profile = (tierRates) => ({ pricing: { tierRates } });

(async () => {
  let r = await shown({ _companyProfileLoaded: true, _companyProfile: profile({ better: 300 }) });
  ok('it uses the price in Settings', r.price === 6000, r.price);
  r = await shown({ _companyProfileLoaded: true, _companyProfile: profile({ better: '312.5' }) });
  ok('a price saved as text or with cents works too', r.price === 6250, r.price);

  const late = { _companyProfileLoaded: false, _companyProfile: {} };
  late._loadCompanyProfile = async function () { this._companyProfile = profile({ better: 300 }); this._companyProfileLoaded = true; };
  r = await shown(late);
  ok('Settings not read yet: it waits for them', r.price === 6000, r.price);

  r = await shown({ _companyProfileLoaded: true, _companyProfile: profile({}) });
  ok('a company with no price set gets the built-in starting price its quotes use', r.price === 20 * BUILT_IN, r.price);
  for (const bad of ['', 0, null, 'abc', -5]) {
    r = await shown({ _companyProfileLoaded: true, _companyProfile: profile({ better: bad }) });
    ok('a price of ' + JSON.stringify(bad) + ' counts as not set', r.price === 20 * BUILT_IN, r.price);
  }

  r = await shown({ _companyProfileLoaded: false, _companyProfile: {}, _loadCompanyProfile: async () => { throw new Error('offline'); } });
  ok('Settings can\'t be read: no figure, never an old one', r.price === null && !/Est\. job/.test(r.html), r.html);
  ok('...and the measurement itself still shows', /20\.0 squares/.test(r.html) && /6\/12/.test(r.html), r.html);
  r = await shown({ _companyProfileLoaded: false, _companyProfile: profile({ better: 300 }), _loadCompanyProfile: async () => {} });
  ok('offline with the company\'s saved copy: that price is used', r.price === 6000, r.price);
  ok('no price per square is typed into the door knocking code', !/TIER_RATES\.better\)?\s*\|\|\s*\d/.test(SRC));

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();

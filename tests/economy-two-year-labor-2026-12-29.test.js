/**
 * tests/economy-two-year-labor-2026-12-29.test.js — Economy full roofs carry a
 * 2-year written workmanship (labor) warranty (Joe, 2026-12-29, J-101; it was
 * 1 year), and an Economy roof signed at 1 year keeps 1.
 *
 *   1. TERMS     Economy 2, every other package unchanged, repairs still 1 when
 *                ticked. Economy's warranty never moves a price.
 *   2. SIGNED    signed, or sent and then signed, before Dec 29 2026 → 1; since → 2.
 *                Nothing is added to the signed price.
 *   3. PAPER     every certificate and the warranty email read that.
 *   4. SETTINGS  a saved copy of the old built-in Economy words is not an override.
 *
 * Run: node tests/economy-two-year-labor-2026-12-29.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
let passed = 0, failed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail ? ' — ' + detail : '')); }
}
const section = (t) => console.log('\n' + t);

const ROWS = require(path.join(ROOT, 'docs/pro/js/customer-estimate-rows.js'));
const ROWS_FN = require(path.join(ROOT, 'functions/customer-estimate-rows.js'));
const DL = require(path.join(ROOT, 'functions/doc-drafts-logic.js'));
const NBD = '1phDvAVXHSg82wDLegAbQFq14Ci1';
const OLD_TEXT = '1-year written workmanship (labor) warranty; does not transfer on sale of property; the shingle manufacturer\'s standard limited warranty applies; no system warranty.';
const OLD_NOTE = 'Builder-grade shingle · 1-yr labor warranty';

const EST = (more) => Object.assign({ id: 'e', leadId: 'l', userId: 'u', tier: 'economy', grandTotal: 100, rows: [{ code: 'X', name: 'Architectural shingles' }] }, more);
const BEFORE = Date.UTC(2026, 10, 1), SINCE = Date.UTC(2027, 0, 4);
function sign(est, before, minted) {
  const fields = ROWS.signedPriceSnapshot(est);
  return Object.assign({}, est, { signedPrice: { at: before ? BEFORE : SINCE, mintedAtMs: minted || undefined, fields, fingerprint: ROWS.pricedFingerprint(fields), totalCents: 10000 } });
}

// A page as the CRM loads it. cfg false = customer.html, which has no estimate-config.js.
function page(cfg, opts) {
  opts = opts || {};
  const win = {
    _userClaims: { companyId: opts.company || NBD }, _companyProfile: { businessRules: opts.rules || {} },
    _brand: () => ({ legalName: opts.company ? 'Sample Roofing LLC' : 'No Big Deal Home Solutions' }),
    document: { getElementById: () => null },
  };
  win.window = win;
  const box = vm.createContext({ window: win, document: win.document, console, setTimeout });
  ['customer-estimate-rows', 'tenant-rules'].concat(cfg ? ['roof-systems', 'estimate-config'] : [], 'warranty-cert')
    .forEach((f) => vm.runInContext(read('docs/pro/js/' + f + '.js'), box, { filename: f }));
  return win;
}

(async () => {
  section('1. The terms');
  const C = page(true).NBD_ESTIMATE_CONFIG;
  ok('Economy 2; Standard 5, Preferred 10, Elite 20, Beyond 20 unchanged', JSON.stringify(C.TIER_LABOR_YEARS) === '{"economy":2,"good":5,"better":10,"best":20,"beyond":20}');
  ok('every full roof package is at least 2 years', Object.values(C.TIER_LABOR_YEARS).every((y) => y >= 2));
  ok('a ticked repair still carries 1 year, an unticked one none',
    ROWS.estimateWarranty({ workKind: 'repair', repairWarranty: true }).text === '1-year workmanship warranty.' && ROWS.estimateWarranty({ workKind: 'repair' }).text === '');
  ok('the browser and the server read one file', read('docs/pro/js/customer-estimate-rows.js') === read('functions/customer-estimate-rows.js'));

  section('2. What an Economy roof was signed with');
  for (const [where, R] of [['browser', ROWS], ['server', ROWS_FN]]) {
    const y = R.economyLaborYears;
    ok(where + ': not signed → 2, the same as the package table', y(EST()) === 2 && y(null) === 2 && y(EST()) === C.TIER_LABOR_YEARS.economy);
    ok(where + ': signed before → 1', y(sign(EST(), true)) === 1);
    ok(where + ': sent at 1 year, signed after the change → 1', y(sign(EST(), false, BEFORE)) === 1);
    ok(where + ': signed since → 2', y(sign(EST())) === 2);
    ok(where + ': no stamp goes by the day it was signed',
      y(EST({ signedAt: '2026-10-05T12:00:00Z' })) === 1 && y(EST({ status: 'signed', createdAt: { seconds: 1790000000 } })) === 1
      && y(EST({ signedAt: '2027-01-05T12:00:00Z' })) === 2);
    ok(where + ': signed as another package, Economy since → today\'s term for the re-sign', y(Object.assign(sign(EST({ tier: 'good' }), true), { tier: 'economy' })) === 2);
  }
  const old = sign(EST(), true);
  ok('an old signed Economy estimate shows no unsigned change', ROWS.hasUnsignedChanges(old) === false && ROWS.hasUnsignedChanges(sign(EST())) === false);
  ok('the last minute of Dec 28 Eastern is before, midnight is since', ROWS.economyLaborYears(EST({ signedAt: '2026-12-29T04:59:00Z' })) === 1
    && ROWS.economyLaborYears(EST({ signedAt: '2026-12-29T05:00:00Z' })) === 2);

  section('3. The paper');
  const cert = (win, est) => { win._customerEstimates = [est]; return win._wcForPacket({ id: 'l' }, est); };
  for (const cfg of [true, false]) {
    const at = cfg ? 'dashboard' : 'customer page';
    const a = cert(page(cfg), old), b = cert(page(cfg), sign(EST()));
    ok(at + ' certificate, signed before: 1 year on every line', a.laborYears === 1 && a.tierLabel === 'Economy — NBD Pledge · 1-Year Labor Warranty'
      && / for one \(1\) year from /.test(a.tierTerms) && /: 1 year from /.test(a.workmanshipLine) && !/2.years?/i.test(JSON.stringify(a)), JSON.stringify(a));
    ok(at + ' certificate, signed since: 2 years on every line', b.laborYears === 2 && b.tierLabel === 'Economy — NBD Pledge · 2-Year Labor Warranty'
      && / for 2 years from /.test(b.tierTerms) && /: 2 years from /.test(b.workmanshipLine) && !/1.year/i.test(JSON.stringify(b)), JSON.stringify(b));
  }
  const g = cert(page(true), sign(EST({ tier: 'good' }), true));
  ok('control: an old signed Standard roof still says 5', g.laborYears === 5 && /: 5 years from /.test(g.workmanshipLine));

  const tpl = read('docs/pro/js/document-generator-templates.js'), pre = read('docs/pro/js/doc-preflight.js'), cust = read('docs/pro/js/customer-bootstrap.module.js');
  ok('the documents-screen certificate reads the signed years', /data\.economyLaborYears = window\.NBDCustomerEstimateRows\.economyLaborYears\(_est\)/.test(pre)
    && /const signedYears = d\.warrantyTier === 'economy' \? Number\(d\.economyLaborYears\) : 0;\n\s*const termYears = signedYears > 0 \? signedYears :/.test(tpl));
  ok('the customer-page certificate reads the signed years', /_tierKey === 'economy' && _spApi\?\.economyLaborYears\?\.\(est\)/.test(cust));

  const { draftDocsForEvent } = require(path.join(ROOT, 'functions/doc-drafts.js'));
  const email = async (est) => {
    const lead = { userId: 'u', companyId: NBD, firstName: 'Pat', name: 'Pat Smith', email: 'pat@example.test', stage: 'install_complete', primaryEstimateId: 'e' };
    const store = { 'leads/l': lead, 'estimates/e': est, ['companyProfile/' + NBD]: { brand: { legalName: 'No Big Deal Home Solutions' } } };
    const ref = (p) => ({ get: async () => ({ exists: p in store, id: p.split('/').pop(), data: () => store[p] }), create: async (d) => { store[p] = d; },
      collection: (c) => col(p + '/' + c) });
    const col = (c) => ({ doc: (id) => ref(c + '/' + id), where: () => col(c), limit: () => col(c), get: async () => ({ docs: [], empty: true, forEach() {} }) });
    const out = await draftDocsForEvent({ collection: col }, { leadId: 'l', event: 'installed' }, { FieldValue: { serverTimestamp: () => 'T' }, logger: { info() {}, warn() {}, error() {} }, now: () => Date.UTC(2027, 0, 4) });
    const d = Object.values(store).find((x) => x && x.kind === 'warranty');
    return d ? d.body : JSON.stringify(out);
  };
  const m1 = await email(old), m2 = await email(sign(EST()));
  ok('warranty email, signed before: 1 year "as written in your signed paperwork"', /labor\) warranty: 1 year from the installation date, as written in your signed paperwork/.test(m1), m1);
  ok('warranty email, signed since: 2 years', /labor\) warranty: 2 years from the installation date/.test(m2), m2);
  ok('the years alone never name a package', /\[\[workmanship warranty term/.test(DL.build('warranty', { lead: {}, brand: { isNbd: true, name: 'X', phone: '1' }, tier: '', economyYears: 2 }).body));

  section('4. Settings saved with the old built-in words');
  const saved = { tiers: { warranty: { economy: OLD_TEXT }, notes: { economy: OLD_NOTE } } };
  const mine = page(true, { rules: saved });
  ok('NBD: the old sentence and note follow the built-in to 2 years', /^2-year written/.test(mine.NBD_ESTIMATE_CONFIG.tierWarrantyText('economy'))
    && /^2-year labor/.test(mine.NBD_ESTIMATE_CONFIG.tierWarrantyBlurb('economy')) && mine.NBDTenantRules.noteFor('economy') === null, mine.NBD_ESTIMATE_CONFIG.tierWarrantyText('economy'));
  const theirs = page(true, { rules: saved, company: 'oaks' });
  ok('another company that saved the 1-year sentence keeps its own 1 year', theirs.NBD_ESTIMATE_CONFIG.tierWarrantyText('economy') === OLD_TEXT
    && theirs.NBD_ESTIMATE_CONFIG.tierWarrantyBlurb('economy') === '1-year labor warranty · no system warranty');

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('FAILED: ' + fails.join(' | ')); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });

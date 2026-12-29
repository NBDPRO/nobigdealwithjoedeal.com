/**
 * tests/economy-two-year-labor-2026-12-29.test.js — Economy full roofs carry a
 * 2-year written workmanship (labor) warranty (Joe, 2026-12-29, J-101; it was
 * 1 year), and a signed Economy roof says the years on its own signed paper.
 *
 *   1. TERMS     Economy 2, every other package unchanged, repairs still 1 when
 *                ticked. Economy's warranty never moves a price.
 *   2. SIGNED    the server reads 1 or 2 off the page the homeowner signed and keeps
 *                it on the signed price; 0 = unread, ask; nothing kept = 1. No date.
 *   3. PAPER     every certificate and the warranty email read that.
 *   4. CHANGE    a change order giving 2 years for 1, signed by both, moves it to 2.
 *   5. SETTINGS  a saved copy of the old built-in Economy words is not an override.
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
// years: what the server kept (undefined = signed before it kept any).
function sign(est, years, at) {
  const fields = ROWS.signedPriceSnapshot(est);
  return Object.assign({}, est, { signedPrice: Object.assign({ at: at || (years === undefined ? BEFORE : SINCE), fields, fingerprint: ROWS.pricedFingerprint(fields), totalCents: 10000 },
    years === undefined ? {} : { economyLaborYears: years }) });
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
    ok(where + ': the years kept on the signed price win: 1, 2, or 0 for unread', y(sign(EST(), 1)) === 1 && y(sign(EST(), 2)) === 2 && y(sign(EST(), 0)) === 0);
    ok(where + ': signed with nothing kept → 1, whatever the day', y(sign(EST())) === 1 && y(sign(EST(), undefined, SINCE)) === 1
      && y(EST({ signedAt: '2027-01-05T12:00:00Z' })) === 1 && y(EST({ status: 'signed' })) === 1);
    ok(where + ': a junk value is not a term', y(sign(EST(), '2')) === 1 && y(sign(EST(), 5)) === 1);
    ok(where + ': signed as another package, Economy since → today\'s term for the re-sign', y(Object.assign(sign(EST({ tier: 'good' })), { tier: 'economy' })) === 2);
  }
  const old = sign(EST());
  ok('the kept years are no part of the price version', [undefined, 0, 1, 2].every((n) => ROWS.hasUnsignedChanges(sign(EST(), n)) === false));

  const ET = require(path.join(ROOT, 'functions/economy-term.js')), SP = require(path.join(ROOT, 'functions/signed-price.js'));
  const NEW_TEXT = C.tierWarrantyText('economy'), esc = (t) => t.replace(/'/g, '&#39;');
  const others = ['good', 'better', 'best', 'beyond'].map((t) => '<p>' + C.tierWarrantyText(t) + '</p>').join('');
  ok('today\'s Economy sentence reads 2, the old one 1', ET.yearsIn('<p>' + esc(NEW_TEXT) + '</p>') === 2 && ET.yearsIn('<p>' + OLD_TEXT + '</p>') === 1);
  ok('a deal page with every package reads Economy\'s', ET.yearsIn(others + '<p>' + NEW_TEXT + '</p>') === 2 && ET.yearsIn(others) === 0);
  ok('split by tags, curly apostrophe: still read', ET.yearsIn('<b>1-year</b> written&nbsp;workmanship (labor)\nwarranty; does not transfer on sale of property; the shingle manufacturer\u2019s standard limited warranty applies') === 1);
  ok('both numbers, no sentence, or a script → 0', ET.yearsIn(OLD_TEXT + NEW_TEXT) === 0 && ET.yearsIn('1-year repair warranty') === 0 && ET.yearsIn(null) === 0
    && ET.yearsIn('<script>' + NEW_TEXT + '</script>') === 0);

  // A fake Firestore: documents by path, update() with dotted paths.
  const fake = (store) => {
    const ref = (p) => ({ path: p, get: async () => ({ exists: !!store[p], id: p.split('/').pop(), data: () => store[p] }) });
    const db = { doc: ref, collection: (c) => ({ doc: (id) => ref(c + '/' + id), where: () => ({ get: async () => ({ docs: [], empty: true }), limit: () => ({ get: async () => ({ docs: [], empty: true }) }) }) }) };
    db.runTransaction = async (fn) => fn({ get: (r) => r.get(), update: (r, patch) => Object.keys(patch).forEach((k) => {
      const at = k.split('.'), last = at.pop(); let o = store[r.path]; at.forEach((x) => { o = o[x]; }); o[last] = patch[k]; }) });
    return db;
  };
  const quiet = { info() {}, warn() {}, error() {} };
  const LEAD = { userId: 'u', companyId: NBD, primaryEstimateId: 'e' };
  const stamp = async (o) => {
    const store = { 'leads/l': LEAD, 'estimates/e': EST({ companyId: NBD, tier: o.tier || 'economy' }), 'leads/l/documents/d': { type: 'contract', htmlPath: o.path || 'documents/u/l/c.html' } };
    if (o.env) store['esign_envelopes/env1'] = Object.assign({ kind: 'estimate', estimateId: 'e', leadId: 'l', pricedAtMs: SINCE, pricedSnapshot: ROWS.signedPriceSnapshot(EST()) }, o.env);
    const read = [];
    const out = await SP.stampSignedPrice(fake(store), { leadId: 'l', event: o.event || 'contract_signed', sourceId: o.env ? 'env_env1' : o.event ? 'deal_x' : 'doc_d',
      meta: { dealPagePath: o.deal } }, { logger: quiet, now: () => SINCE, readFile: async (p) => { read.push(p); if (o.page == null) throw new Error('gone'); return o.page; } });
    return { y: store['estimates/e'].signedPrice.economyLaborYears, read, out };
  };
  ok('signing a contract that says 1 keeps 1, though the server now sells 2', (await stamp({ page: OLD_TEXT })).y === 1);
  ok('signing a contract that says 2 keeps 2', (await stamp({ page: NEW_TEXT })).y === 2);
  ok('a contract that can\'t be read, or is not in this customer\'s folder, keeps 0', (await stamp({})).y === 0 && (await stamp({ page: NEW_TEXT, path: 'documents/u/other/c.html' })).y === 0
    && (await stamp({ page: NEW_TEXT, path: 'documents/stranger/l/c.html' })).y === 0);
  const dl = await stamp({ event: 'deal_accepted', deal: 'deal_rooms/u/x.html', page: others + OLD_TEXT });
  ok('a deal page is read from the token\'s own path', dl.y === 1 && dl.read.join() === 'deal_rooms/u/x.html');
  ok('an e-sign contract keeps the term it was sent at; one sent before the change is 1',
    (await stamp({ env: { economyLaborYears: 2 } })).y === 2 && (await stamp({ env: {} })).y === 1);
  const gd = await stamp({ tier: 'good', page: NEW_TEXT });
  ok('another package keeps nothing and reads no file', gd.y === undefined && gd.read.length === 0 && gd.out.stamped === true && !('readYearsAt' in gd.out));
  ok('the e-sign route stamps today\'s term when it sends', /economyLaborYears: require\('\.\/customer-estimate-rows'\)\.ECONOMY_LABOR_YEARS/.test(read('functions/esign-envelope.js'))
    && ROWS.ECONOMY_LABOR_YEARS === C.TIER_LABOR_YEARS.economy);
  ok('the deal route hands over the page path', /dealPagePath: info\.htmlPath/.test(read('functions/job-spine.js')));

  section('3. The paper');
  const cert = (win, est) => { win._customerEstimates = [est]; return win._wcForPacket({ id: 'l' }, est); };
  for (const cfg of [true, false]) {
    const at = cfg ? 'dashboard' : 'customer page';
    const a = cert(page(cfg), old), b = cert(page(cfg), sign(EST(), 2)), z = cert(page(cfg), sign(EST(), 0));
    ok(at + ' certificate, signed at 1: 1 year on every line', a.laborYears === 1 && a.tierLabel === 'Economy — NBD Pledge · 1-Year Labor Warranty'
      && / for one \(1\) year from /.test(a.tierTerms) && /: 1 year from /.test(a.workmanshipLine) && !/2.years?/i.test(JSON.stringify(a)), JSON.stringify(a));
    ok(at + ' certificate, signed at 2: 2 years on every line', b.laborYears === 2 && b.tierLabel === 'Economy — NBD Pledge · 2-Year Labor Warranty'
      && / for 2 years from /.test(b.tierTerms) && /: 2 years from /.test(b.workmanshipLine) && !/1.year/i.test(JSON.stringify(b)), JSON.stringify(b));
    ok(at + ' packet, contract unread: no warranty page, and it says why', z.none === true && z.yearsUnread === true && !z.noWarranty);
  }
  const g = cert(page(true), sign(EST({ tier: 'good' })));
  ok('control: an old signed Standard roof still says 5', g.laborYears === 5 && /: 5 years from /.test(g.workmanshipLine));

  const tpl = read('docs/pro/js/document-generator-templates.js'), pre = read('docs/pro/js/doc-preflight.js'), cust = read('docs/pro/js/customer-bootstrap.module.js');
  ok('the documents-screen certificate reads the signed years', /data\.economyLaborYears = window\.NBDCustomerEstimateRows\.economyLaborYears\(_est\)/.test(pre)
    && /const signedYears = d\.warrantyTier === 'economy' \? Number\(d\.economyLaborYears\) : 0;\n\s*const termYears = signedYears > 0 \? signedYears :/.test(tpl));
  ok('the customer-page certificate reads the signed years', /_ecoYears = _jobW \? 0 : _spApi\?\.economyLaborYears\?\.\(est\)/.test(cust) && /_tierKey === 'economy' && _ecoYears/.test(cust));
  ok('both ask before printing when the contract was unread', /_ecoYears = await window\._wcAskYears/.test(cust) && /if \(!_ecoYears\) return;/.test(cust)
    && /economyLaborYears = await window\._wcAskYears/.test(pre) && /if \(!mergedData\.economyLaborYears\) return;/.test(pre));
  const asks = async (typed) => { const w = page(true); w.nbdPrompt = async () => typed; return w._wcAskYears(); };
  ok('only 1 or 2 is taken; anything else makes no certificate', (await asks('1')) === 1 && (await asks(' 2 years ')) === 2 && (await asks('5')) === 0 && (await asks('')) === 0 && (await asks(null)) === 0
    && /if \(isNbd && _wcYearsUnread\(tier\)\) \{\s*const _y = await _wcAskYears\(\);\s*if \(!_y\) return;/.test(read('docs/pro/js/warranty-cert.js')));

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
  const m1 = await email(old), m2 = await email(sign(EST(), 2)), m0 = await email(sign(EST(), 0));
  ok('warranty email, signed at 1: 1 year "as written in your signed paperwork"', /labor\) warranty: 1 year from the installation date, as written in your signed paperwork/.test(m1), m1);
  ok('warranty email, signed at 2: 2 years', /labor\) warranty: 2 years from the installation date, as written in your signed paperwork/.test(m2), m2);
  ok('warranty email, contract unread: the blank stays, so it can\'t send', /\[\[workmanship warranty term/.test(m0) && !/as written in your signed paperwork/.test(m0), m0);
  ok('the years alone never name a package', /\[\[workmanship warranty term/.test(DL.build('warranty', { lead: {}, brand: { isNbd: true, name: 'X', phone: '1' }, tier: '', economyYears: 2 }).body));

  section('4. The contract change: 2 years in place of 1');
  const said = /var ECONOMY_TERM_CHANGE = ([\s\S]*?);\n/.exec(pre);
  const CHANGE = said ? vm.runInNewContext(said[1]) : '';
  ok('the prefilled words are the ones the server looks for', ET.CHANGE_RE.test(CHANGE), CHANGE);
  const box = (role, done) => '<div class="nbd-sig-block" data-nbd-sig="' + role + '" data-label="x"' + (done ? ' data-nbd-sig-finalized="1"' : '') + '></div>';
  const change = async (o) => {
    const est = o.est || sign(EST({ companyId: NBD }), undefined, SINCE);
    const store = { 'leads/l': LEAD, 'estimates/e': est, 'leads/l/documents/co': { type: o.type || 'change_order', htmlPath: o.path || 'documents/u/l/co.html' } };
    const out = await ET.applyTermChange(fake(store), { leadId: 'l', docId: 'co' }, { logger: quiet, readFile: async () => (o.html != null ? o.html : '<p>' + esc(CHANGE) + '</p>') + (o.boxes || box('homeowner', 1) + box('rep', 1)) });
    return Object.assign({ y: ROWS.economyLaborYears(store['estimates/e']), changed: ROWS.hasUnsignedChanges(store['estimates/e']) }, out);
  };
  ok('it changes only the term, in Lincoln\'s words', /^Written contract amendment\. .* This amendment changes only that term\. The signed paperwork otherwise stays as written\.$/.test(CHANGE) && !/match|lifetime/i.test(CHANGE));
  const done = await change({});
  ok('signed by both: the roof is now 2, and the price version has not moved', done.applied === true && done.y === 2 && done.changed === false, JSON.stringify(done));
  ok('the homeowner alone, or the company alone, changes nothing', (await change({ boxes: box('homeowner', 1) + box('rep', 0) })).y === 1 && (await change({ boxes: box('homeowner', 0) + box('rep', 1) })).y === 1);
  ok('a co-owner who has not signed holds it', (await change({ boxes: box('homeowner', 1) + box('homeowner2', 0) + box('rep', 1) })).reason === 'not_signed_by_both');
  ok('any other change order, or another document, changes nothing', (await change({ html: '<p>Add a skylight.</p>' })).y === 1 && (await change({ type: 'contract' })).y === 1);
  ok('a file outside this customer\'s folder changes nothing', (await change({ path: 'documents/u/other/co.html' })).y === 1);
  ok('another company\'s estimate, or a Standard roof, is not touched', (await change({ est: sign(EST({ userId: 'x', companyId: 'y' })) })).reason === 'estimate_other_tenant'
    && (await change({ est: sign(EST({ companyId: NBD, tier: 'good' })) })).reason === 'not_economy');
  ok('an unread contract moves to 2 as well', (await change({ est: sign(EST({ companyId: NBD }), 0) })).y === 2);
  ok('every signing route asks: in person, remote, and the company\'s countersign',
    ['in-person-signing-logic', 'job-spine', 'remote-signing'].every((f) => /if \((?:type|docMeta\.type|meta\.type) === 'change_order'\) await require\('\.\/economy-term'\)\.applyTermChange\(/.test(read('functions/' + f + '.js'))));
  ok('the change order opens with those words only for an Economy roof signed at 1 since Dec 29', /source: 'computed\.economyTermChange'/.test(pre)
    && /signedAsEconomy\(est\) && _er\.economyLaborYears\(est\) === 1\s*&& Number\(_sp\.at\) >= _er\.ECONOMY_TWO_YEARS_SINCE/.test(pre));
  ok('a roof signed the last minute of Dec 28 Eastern is not part of it; from midnight it is', (await change({ est: sign(EST({ companyId: NBD }), 1, Date.UTC(2026, 11, 29, 4, 59)) })).reason === 'signed_before'
    && (await change({ est: sign(EST({ companyId: NBD }), 1, Date.UTC(2026, 11, 29, 5)) })).y === 2);

  section('5. Settings saved with the old built-in words');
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

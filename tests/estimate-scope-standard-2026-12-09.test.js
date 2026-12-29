/**
 * tests/estimate-scope-standard-2026-12-09.test.js
 *
 * The estimate scope standard (docs/pro/js/estimate-scope-standard.js) and its
 * wiring into the real estimate-finalization.js formatters (run in a vm).
 * Covers: standard lines + a stated sweep number, measured (not order)
 * quantities, cents-only change-order rates that are never invented, the
 * insurance additions, and tenant isolation (another tenant never inherits
 * NBD's rates, wording or brand). Every negative assertion is gated by
 * rendered() so a blank page cannot pass for "nothing leaked".
 *
 * Run: node tests/estimate-scope-standard-2026-12-09.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { parseTags } = require('./lib/src-kit');

const ROOT = path.join(__dirname, '..');
const S = require(path.join(ROOT, 'docs/pro/js/estimate-scope-standard.js'));

let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail ? '\n      ' + String(detail).slice(0, 300) : '')); }
}
function section(t) { console.log('\n' + t); }
const text = (h) => String(h || '').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ');

section('standard scope lines');
{
  const lines = S.resolveScopeLines({}, { squares: 28.5 });
  const keys = lines.map(l => l.key);
  ['quantity', 'preparation', 'tearoff', 'underlayment', 'flashings', 'nailing', 'sweeps', 'ventilation', 'permit', 'cleanup', 'gutters']
    .forEach(k => ok('has line: ' + k, keys.includes(k)));
  // Owner, 2026-12-15: "(measured)" prints only when a measurement report is attached. No report here (ctx.measured is
  // not true), so the first line states the squares and claims nothing about where they came from.
  ok('quantity line states the squares and, with no report, claims nothing: label "Quantity", no "(measured)"',
    lines[0].key === 'quantity' && lines[0].label === 'Quantity' && lines[0].text === '28.5-square roof replacement.', JSON.stringify(lines[0]));
  ok('sweeps line states a number (default 2)', /2 times/.test(lines.find(l => l.key === 'sweeps').text));
  ok('tenant sweep count wins', /3 times/.test(S.resolveScopeLines({ estimateScope: { magneticSweepPasses: 3 } }, {}).find(l => l.key === 'sweeps').text));
  ok('junk sweep count falls back, never "0"', /2 times/.test(S.resolveScopeLines({ estimateScope: { magneticSweepPasses: 0 } }, {}).find(l => l.key === 'sweeps').text));
  // The default sentence lists two occasions, so it is only true for 2 passes. Any other count states the count alone.
  const sweepsFor = (v, lines) => S.resolveScopeLines({ estimateScope: Object.assign({ magneticSweepPasses: v }, lines ? { lines } : {}) }, {}).find(l => l.key === 'sweeps').text;
  ok('2 passes: the two-occasion sentence, word for word', sweepsFor(2) === 'The property is swept with a magnetic roller 2 times: once at the end of each tear-off day and once at final cleanup.', sweepsFor(2));
  ok('1 pass reads "1 time" and lists no second occasion', sweepsFor(1) === 'The property is swept with a magnetic roller 1 time.', sweepsFor(1));
  ok('3 and 10 passes state the count and no two-occasion list', sweepsFor(3) === 'The property is swept with a magnetic roller 3 times.' && sweepsFor(10) === 'The property is swept with a magnetic roller 10 times.', sweepsFor(3) + ' | ' + sweepsFor(10));
  ok('a stored count above 10 reads as 10, the most the form and the rule allow', S.sweepPasses({ estimateScope: { magneticSweepPasses: 11 } }) === 10 && S.sweepPasses({ estimateScope: { magneticSweepPasses: 9999 } }) === 10);
  ok('a stored count that is not a whole number above zero reads as the default', [true, '3', 2.5, -1, NaN, [4], {}].every(v => S.sweepPasses({ estimateScope: { magneticSweepPasses: v } }) === S.DEFAULT_SWEEP_PASSES));
  ok('a company\'s own sweeps sentence still gets its count', sweepsFor(3, { sweeps: 'We sweep {sweepPasses} times.' }) === 'We sweep 3 times.' && sweepsFor(1, { sweeps: 'We sweep the yard {sweepTimes}.' }) === 'We sweep the yard 1 time.');
  ok('no squares known: no quantity line is invented', !S.resolveScopeLines({}, {}).some(l => l.key === 'quantity'));
  const edited = S.resolveScopeLines({ estimateScope: { lines: { cleanup: 'We haul it all away.', gutters: '' } } }, {});
  ok('tenant can reword a line', edited.find(l => l.key === 'cleanup').text === 'We haul it all away.');
  ok('tenant can remove a line with an empty string', !edited.some(l => l.key === 'gutters'));
  ok('defaults name no company, state or price', !lines.some(l => /NBD|No Big Deal|Kentucky|Ohio|\$\d/.test(l.text)));
  ok('measured squares come from rawSqft, not the waste-padded figure', S.squaresFromMeasurements({ rawSqft: 2850, waste: 1.17 }) === 28.5);
  ok('no measurement -> null', S.squaresFromMeasurements({}) === null);
  // A roof that is not shingles (metal, a flat membrane, wood, tile, slate): the same lines, three of them reworded.
  const other = S.resolveScopeLines({}, { squares: 28.5, covering: 'other' });
  const line = (list, k) => list.find(l => l.key === k) || {};
  const reworded = ['underlayment', 'flashings', 'nailing'];
  ok('non-shingle roof: the same lines in the same order', other.map(l => l.key).join() === keys.join(), other.map(l => l.key).join());
  ok('non-shingle roof: no line speaks of shingles, starter or a nailing pattern', !other.some(l => /shingle|starter|nailing/i.test(l.label + ' ' + l.text)), other.filter(l => /shingle|starter|nailing/i.test(l.label + ' ' + l.text)).map(l => l.label + ': ' + l.text).join(' | '));
  ok('non-shingle roof: the three reworded lines, word for word',
    line(other, 'underlayment').label === 'Underlayment' && line(other, 'underlayment').text === 'The underlayment or base layers your roof system calls for are installed over the full deck before the new roofing goes on.' &&
    line(other, 'flashings').label === 'Flashings, vents and pipe boots' && line(other, 'flashings').text === 'Flashings, roof vents and pipe boots are replaced with new material, not reused, unless the scope says otherwise.' &&
    line(other, 'nailing').label === 'Fastening' && line(other, 'nailing').text === 'The new roofing is fastened or attached the way its manufacturer requires for the product and the roof slope.',
    reworded.map(k => line(other, k).label + ': ' + line(other, k).text).join(' | '));
  ok('non-shingle roof: every other line is the standard one', other.filter(l => !reworded.includes(l.key)).length === lines.length - 3 && other.filter(l => !reworded.includes(l.key)).every(l => l.label === line(lines, l.key).label && l.text === line(lines, l.key).text));
  const own = S.resolveScopeLines({ estimateScope: { lines: { nailing: 'Panels are clipped to the deck.', flashings: '' } } }, { covering: 'other' });
  ok('non-shingle roof: a company\'s own wording for a line still wins, and so does a line it removed', line(own, 'nailing').text === 'Panels are clipped to the deck.' && !own.some(l => l.key === 'flashings') && line(own, 'underlayment').label === 'Underlayment');
  ok('a shingle roof, and a roof whose covering is not known, keep the standard wording', ['shingle', null, undefined, ''].every(c => S.resolveScopeLines({}, { squares: 28.5, covering: c }).map(l => l.label + l.text).join('|') === lines.map(l => l.label + l.text).join('|')));
  ok('the subject-to-confirmation box has a wording with no shingle in it', !/shingle/i.test(S.NON_SHINGLE_SUBJECT_TO_CONFIRMATION_TEXT) && S.NON_SHINGLE_SUBJECT_TO_CONFIRMATION_TEXT === S.SUBJECT_TO_CONFIRMATION_TEXT.replace('shingle color, pipe boot color, drip edge color', 'product color') && /shingle color/.test(S.SUBJECT_TO_CONFIRMATION_TEXT));
  // The underlayment line is the same sentence on every document. "The product for your package is named in the package
  // table." was taken out (owner, 2026-12-15), so the old ctx.packages flag no longer changes anything.
  const UNDER = 'Underlayment is installed over the full deck, with ice and water barrier at the eaves, valleys and other vulnerable areas.';
  const PACKAGE_FLAGS = [true, false, undefined, null, 'yes', 1, {}];
  const packageTalk = (list) => list.filter(l => /package table|named in the package/i.test(l.label + ' ' + l.text));
  ok('the underlayment line is the standard sentence, word for word', line(lines, 'underlayment').text === UNDER, line(lines, 'underlayment').text);
  ok('...and it stays that sentence whatever a caller passes as packages, true included', PACKAGE_FLAGS.every(p => line(S.resolveScopeLines({}, { squares: 28.5, packages: p }), 'underlayment').text === UNDER),
    PACKAGE_FLAGS.map(p => line(S.resolveScopeLines({}, { squares: 28.5, packages: p }), 'underlayment').text.slice(-40)).join(' | '));
  ok('...no line of any kind on any document names a package table', PACKAGE_FLAGS.every(p => packageTalk(S.resolveScopeLines({}, { squares: 28.5, packages: p })).length === 0)
    && packageTalk(S.resolveScopeLines({}, { squares: 28.5, packages: true, measured: true })).length === 0);
  ok('...and no line changes with packages: every line is the same as when it is left out', PACKAGE_FLAGS.every(p => S.resolveScopeLines({}, { squares: 28.5, packages: p }).map(l => l.label + l.text).join('|') === lines.map(l => l.label + l.text).join('|')));
  ok('a roof that is not shingles never points at a package table', PACKAGE_FLAGS.every(p => packageTalk(S.resolveScopeLines({}, { covering: 'other', packages: p })).length === 0)
    && line(S.resolveScopeLines({}, { covering: 'other', packages: true }), 'underlayment').text === line(other, 'underlayment').text);
  ok('a company\'s own underlayment sentence is printed as written, whatever packages says', PACKAGE_FLAGS.every(p => line(S.resolveScopeLines({ estimateScope: { lines: { underlayment: 'We use what the code calls for.' } } }, { packages: p }), 'underlayment').text === 'We use what the code calls for.'));
}

section('change-order rates (cents, never invented)');
{
  ok('no rates set: no dollar figure and still a written-change-order promise',
    !/\$/.test(S.changeOrderClause({})) && /written change order/.test(S.changeOrderClause({})));
  const c = S.changeOrderClause({ paymentTerms: { deckingPerSheetCents: 8500 }, estimateScope: { changeOrderRates: { extraLayerPerSquareCents: 4250, fasciaPerLinearFootCents: null } } });
  ok('prints the rates that are set, in dollars', /\$85 per sheet/.test(c) && /\$42\.50 per square/.test(c), c);
  ok('does not print the rate that is not set', !/fascia: \$/.test(c));
  ok('decking has ONE home: paymentTerms. A decking rate under estimateScope is ignored', !/decking: \$/.test(S.changeOrderClause({ estimateScope: { changeOrderRates: { deckingPerSheetCents: 7700 } } })));
  ok('dollars -> cents at the settings boundary', S.dollarsToCents('$1,200.5') === 120050 && S.dollarsToCents('85') === 8500);
  ok('blank / junk / zero -> null', S.dollarsToCents('') === null && S.dollarsToCents('abc') === null && S.dollarsToCents('0') === null);
  ok('cents -> text has no float drift', S.centsToText(1999) === '$19.99' && S.centsToText(100000) === '$1,000');
  ok('cents under ten keep their leading zero ($1.05, never $1.5)', S.centsToText(105) === '$1.05' && S.centsToText(5) === '$0.05' && S.centsToText(110) === '$1.10' && S.centsToText(100) === '$1');
  const fractional = { paymentTerms: { deckingPerSheetCents: 85.5 }, estimateScope: { changeOrderRates: { extraLayerPerSquareCents: 4250.5, fasciaPerLinearFootCents: 0.5 } } };
  ok('a stored rate that is not whole cents is not printed', Object.values(S.changeOrderRates(fractional)).every(v => v === null) && !/\$/.test(S.changeOrderClause(fractional)), JSON.stringify(S.changeOrderRates(fractional)));
  ok('stored not-included items that are not text are skipped, never printed as "[object Object]"', S.resolveNotIncluded({ estimateScope: { notIncluded: ['Paint.', 1, { a: 1 }, null, true, ['x'], '  ', 'Drywall.'] } }).join('|') === 'Paint.|Drywall.', S.resolveNotIncluded({ estimateScope: { notIncluded: ['Paint.', 1, { a: 1 }, null, true, ['x'], '  ', 'Drywall.'] } }).join('|'));
}

section('insurance additions');
{
  // The helper lays out facts. Whether the job is an insurance job is the formatter's call (the estimate's mode, or a
  // Kentucky claim hold): see "wired into the real formatters" below and tests/estimate-two-copies-2026-12-10.test.js.
  ok('nothing to lay out -> null; an insurance job with no facts gets the wording and no rows', S.insuranceAdditions(null) === null && S.insuranceAdditions({}).rows.length === 0);
  const a = S.insuranceAdditions({ damageType: 'Roof - Hail', roofAge: 14 });   // the linked lead's Damage Type and roof age
  ok('uses "Repair Estimate" wording', a.title === 'Repair Estimate');
  const get = (l) => (a.rows.find(r => r.label === l) || {}).value;
  ok('damage type and roof age, as the lead has them', get('Damage type') === 'Roof - Hail' && get('Roof age') === '14 years' && a.rows.length === 2, JSON.stringify(a.rows));
  ok('a fact with no value prints no row, never a dash; a roof age of 0 is a value', S.insuranceAdditions({ damageType: '  ', roofAge: null }).rows.length === 0
    && S.insuranceAdditions({ roofAge: 0 }).rows.map(r => r.label + ' ' + r.value).join() === 'Roof age 0 years');
  const ageOf = (v) => S.insuranceAdditions({ roofAge: v }).rows.map(r => r.value).join();
  ok('a roof age of 1 reads "1 year", not "1 years"', ageOf(1) === '1 year' && ageOf('1') === '1 year' && ageOf(2) === '2 years' && ageOf(1.5) === '1.5 years' && ageOf('about 15') === 'about 15', [ageOf(1), ageOf('1'), ageOf(2), ageOf(1.5), ageOf('about 15')].join(' | '));
}

section('itemized copy: the roof area beside its order quantities');
{
  // "Measured roof area" is said only when a measurement report supplied the area (ctx.measured === true). Otherwise
  // the sentence says what the area is for: the roof area used for this estimate.
  const WASTE = ' Quantities figured from roof area include 15% for waste, so they are order quantities.';
  ok('a measurement report: "Measured roof area" and the waste the lines carry', S.itemizedQuantityNote({ squares: 28.5, waste: 1.15, measured: true }) === 'Measured roof area: 28.5 squares.' + WASTE, S.itemizedQuantityNote({ squares: 28.5, waste: 1.15, measured: true }));
  ok('no report: "Roof area used for this estimate", the waste sentence unchanged', S.itemizedQuantityNote({ squares: 28.5, waste: 1.15 }) === 'Roof area used for this estimate: 28.5 squares.' + WASTE, S.itemizedQuantityNote({ squares: 28.5, waste: 1.15 }));
  ok('...anything but a plain true is "no report"', ['yes', 1, {}, [], null, undefined, false].every(m => S.itemizedQuantityNote({ squares: 28.5, waste: 1.15, measured: m }) === 'Roof area used for this estimate: 28.5 squares.' + WASTE));
  ok('the engine default of 1.17 reads as 17%, with or without a report', S.itemizedQuantityNote({ squares: 20, waste: 1.17 }).indexOf('include 17% for waste') > -1 && S.itemizedQuantityNote({ squares: 20, waste: 1.17, measured: true }).indexOf('include 17% for waste') > -1);
  ok('no waste factor known, or none applied: the area alone',
    S.itemizedQuantityNote({ squares: 28.5 }) === 'Roof area used for this estimate: 28.5 squares.' && S.itemizedQuantityNote({ squares: 28.5, waste: 1 }) === 'Roof area used for this estimate: 28.5 squares.'
    && S.itemizedQuantityNote({ squares: 28.5, measured: true }) === 'Measured roof area: 28.5 squares.' && S.itemizedQuantityNote({ squares: 28.5, waste: 1, measured: true }) === 'Measured roof area: 28.5 squares.');
  ok('no roof area: nothing is claimed, report or not', S.itemizedQuantityNote({ waste: 1.15 }) === '' && S.itemizedQuantityNote(null) === '' && S.itemizedQuantityNote({ squares: 'abc', waste: 1.15 }) === ''
    && S.itemizedQuantityNote({ waste: 1.15, measured: true }) === '' && S.itemizedQuantityNote({ squares: 0, measured: true }) === '');
}

section('"(measured)" only with a measurement report');
{
  const isRM = (m) => (typeof S.isReportMeasured === 'function' ? S.isReportMeasured(m) : 'S.isReportMeasured is missing');
  const first = (ctx) => S.resolveScopeLines({}, ctx)[0];
  // The signal: the area on the estimate still equals the area the report returned. reportSqft is stamped where a report
  // enters the builder; a typed figure, a template default or a hand edit stops matching it.
  ok('isReportMeasured is exported (gate)', typeof S.isReportMeasured === 'function');
  ok('the estimate holds the report\'s own area: measured', isRM({ rawSqft: 2850, reportSqft: 2850 }) === true);
  ok('...compared to the square foot, as the quantity line is: 2850.4 against 2850 is the same roof', isRM({ rawSqft: 2850.4, reportSqft: 2850 }) === true && isRM({ rawSqft: 2850, reportSqft: 2850.4 }) === true);
  ok('the area was changed after the report (typed, a template default, the draw tool): not measured', isRM({ rawSqft: 2000, reportSqft: 2850 }) === false && isRM({ rawSqft: 2851, reportSqft: 2850 }) === false && isRM({ rawSqft: 2849, reportSqft: 2850 }) === false);
  ok('no report ever stamped (a typed figure, a template default, a saved estimate from before the stamp): not measured', isRM({ rawSqft: 2850 }) === false && isRM({ rawSqft: 2850, reportSqft: 0 }) === false && isRM({ rawSqft: 2850, reportSqft: null }) === false);
  ok('a report with no area on the estimate, or nothing at all: not measured', isRM({ reportSqft: 2850 }) === false && isRM({ rawSqft: 0, reportSqft: 0 }) === false && isRM({}) === false && isRM(null) === false && isRM(undefined) === false && isRM('x') === false);
  ok('...and junk in either field is not a report', [NaN, 'abc', -5, {}, []].every(v => isRM({ rawSqft: v, reportSqft: v }) === false && isRM({ rawSqft: 2850, reportSqft: v }) === false && isRM({ rawSqft: v, reportSqft: 2850 }) === false));

  ok('roofQuantityText: the squares, then "(measured)" only for a report',
    S.roofQuantityText(28.5) === '28.5-square roof replacement.' && S.roofQuantityText(28.5, false) === '28.5-square roof replacement.' && S.roofQuantityText(28.5, true) === '28.5-square roof replacement (measured).'
    && S.roofQuantityText(28.456) === '28.46-square roof replacement.' && S.roofQuantityText(28) === '28-square roof replacement.', [S.roofQuantityText(28.5), S.roofQuantityText(28.5, true)].join(' | '));
  ok('roofQuantityText: anything but a plain true is no report', ['yes', 1, {}, [], null, undefined, 0, ''].every(m => S.roofQuantityText(28.5, m) === '28.5-square roof replacement.'));
  ok('roofQuantityText: no squares, no sentence', S.roofQuantityText(null, true) === '' && S.roofQuantityText(0, true) === '' && S.roofQuantityText('abc') === '');

  const un = first({ squares: 28.5 }), rep = first({ squares: 28.5, measured: true });
  ok('first scope line, no report: label "Quantity", no "(measured)"', un.key === 'quantity' && un.label === 'Quantity' && un.text === '28.5-square roof replacement.', JSON.stringify(un));
  ok('first scope line, a report: label "Measured quantity" and "(measured)"', rep.key === 'quantity' && rep.label === 'Measured quantity' && rep.text === '28.5-square roof replacement (measured).', JSON.stringify(rep));
  ok('measured:"yes", 1, {} and false stay unmeasured: only a plain true is a report', ['yes', 1, {}, [], false, null, undefined].every(m => { const l = first({ squares: 28.5, measured: m }); return l.label === 'Quantity' && l.text === '28.5-square roof replacement.'; }));
  ok('a report with no squares prints no quantity line at all (the flag alone claims nothing)', !S.resolveScopeLines({}, { measured: true }).some(l => l.key === 'quantity') && !S.resolveScopeLines({}, { squares: 0, measured: true }).some(l => l.key === 'quantity'));
  ok('the word "measured" is on no other line, report or not', [{ squares: 28.5 }, { squares: 28.5, measured: true }, { squares: 28.5, covering: 'other', measured: true }].every(c => !S.resolveScopeLines({}, c).slice(1).some(l => /measured/i.test(l.label + ' ' + l.text)))
    && !S.resolveScopeLines({}, { squares: 28.5 }).some(l => /measured/i.test(l.label + ' ' + l.text)));
  ok('"measured" changes only the first line: the rest of the block is identical', S.resolveScopeLines({}, { squares: 28.5 }).slice(1).map(l => l.label + l.text).join('|') === S.resolveScopeLines({}, { squares: 28.5, measured: true }).slice(1).map(l => l.label + l.text).join('|'));
  ok('the cover line never says "(measured)": that word belongs to the scope list', S.oneLineScope({ squares: 28.5, address: '1 Main St' }) === '28.5-square roof replacement at 1 Main St' && !/measured/i.test(S.oneLineScope({ squares: 28.5, address: '1 Main St' })));
}

section('wired into the real formatters (vm)');
{
  function load(profile, withScope, rows) {
    const win = {
      NBDCustomerEstimateRows: rows,
      NBD_COMPANY_PROFILE_DEFAULTS: {},
      _legal: () => profile,
      _brand: () => ({ legalName: 'Acme Roofing', displayName: 'Acme Roofing', seal: 'ACME', docPrefix: 'ACME', colors: {} }),
      _isNbdBrandProfile: () => false,
      _leads: [{ id: 'L1', damageType: 'Roof - Hail', roofAge: 14 }]
    };
    win.window = win;
    const ctx = vm.createContext(Object.assign(win, { console: { log() {}, warn() {}, error() {} }, document: undefined }));
    if (withScope) vm.runInContext(fs.readFileSync(path.join(ROOT, 'docs/pro/js/estimate-scope-standard.js'), 'utf8'), ctx);
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'docs/pro/js/estimate-finalization.js'), 'utf8'), ctx);
    return ctx.window.EstimateFinalization;
  }
  // An insurance job as the builder hands it over: the estimate carries its mode, the claim box its own fields, and
  // the customer the link to the lead (the lead is found in window._leads).
  const estimate = { mode: 'insurance', lines: [{ name: 'Tear-off', category: 'tearoff', qty: 1, unit: 'SQ', matCost: 0, labCost: 100 }], total: 18250 };
  const meta = { customer: { name: 'Pat Homeowner', address: '1 Main St', leadId: 'L1' }, measurements: { rawSqft: 2850 }, estimate: { number: 'T-1', date: '2026-12-09' },
                 claim: { carrier: 'State Farm', number: 'CLM-1', adjuster: '', dateOfLoss: '2026-05-01', deductible: 1000, acv: null, recoverableDepreciation: null, policyNumber: '' } };
  const rendered = (h) => typeof h === 'string' && h.length > 500 && /<html/i.test(h) && /Pat Homeowner/.test(h);

  // Tenant with its own rate and no NBD anything.
  const tenant = { paymentTerms: { deckingPerSheetCents: 9900 } };
  const pair = load(tenant, true).formatEstimatePair(estimate, meta);
  const cust = text(pair.customerTotal.html), item = text(pair.itemized.html);
  ok('customer copy rendered', rendered(pair.customerTotal.html));
  ok('itemized copy rendered', rendered(pair.itemized.html));
  ok('cover states scope and total near the front', cust.indexOf('28.5-square roof replacement') > -1 && cust.indexOf('28.5-square') < cust.indexOf('What Is Included'));
  ok('subject-to-confirmation box present', /Subject to confirmation/.test(cust));
  ok('included AND not-included sections', /What Is Included/.test(cust) && /What Is Not Included/.test(cust));
  ok('change order prints the tenant rate', /\$99 per sheet/.test(cust));
  ok('both copies carry the same total', /\$18,250/.test(cust) && /\$18,250/.test(item));
  // "(measured)" on the real copies: this estimate's meta carries a typed 2850 and no report stamp.
  ok('no report: the Customer Total copy lists "Quantity: 28.5-square roof replacement." and never says measured', cust.indexOf('Quantity: 28.5-square roof replacement. ') > -1 && !/measured/i.test(cust), (/[^.]*measured[^.]*/i.exec(cust) || [''])[0]);
  ok('no report: the Itemized copy says "Roof area used for this estimate: 28.5 squares" and never "Measured roof area"', item.indexOf('Roof area used for this estimate: 28.5 squares.') > -1 && !/measured/i.test(item), (/[^.]*measured[^.]*/i.exec(item) || [''])[0]);
  {
    const withReport = load(tenant, true).formatEstimatePair(estimate, Object.assign({}, meta, { measurements: { rawSqft: 2850, reportSqft: 2850 } }));
    const rc = text(withReport.customerTotal.html), ri = text(withReport.itemized.html);
    ok('a report is attached (gate: rendered)', rendered(withReport.customerTotal.html) && rendered(withReport.itemized.html));
    ok('a report: the Customer Total copy lists "Measured quantity: 28.5-square roof replacement (measured)."', rc.indexOf('Measured quantity: 28.5-square roof replacement (measured). ') > -1, (/[^.]*roof replacement[^.]*/i.exec(rc) || [''])[0]);
    ok('a report: the Itemized copy says "Measured roof area: 28.5 squares"', ri.indexOf('Measured roof area: 28.5 squares.') > -1 && ri.indexOf('Roof area used for this estimate') === -1);
    const edited = load(tenant, true).formatEstimatePair(estimate, Object.assign({}, meta, { measurements: { rawSqft: 3100, reportSqft: 2850 } }));
    ok('the rep changed the area after the report: both copies print plain, at the new 31 squares', text(edited.customerTotal.html).indexOf('Quantity: 31-square roof replacement. ') > -1 && !/measured/i.test(text(edited.customerTotal.html))
      && text(edited.itemized.html).indexOf('Roof area used for this estimate: 31 squares.') > -1 && !/measured/i.test(text(edited.itemized.html)));
  }
  ok('insurance block on the itemized copy only', /Repair Estimate/.test(item) && !/Repair Estimate/.test(cust));
  ok('...with the lead\'s damage type and roof age, and no dash rows', item.indexOf('Damage type Roof - Hail') > -1 && item.indexOf('Roof age 14 years') > -1 && item.indexOf('Cause of loss') === -1);
  const cashPair = load(tenant, true).formatEstimatePair(Object.assign({}, estimate, { mode: 'cash' }), meta);
  ok('the same estimate as a cash job: no insurance block on either copy', rendered(cashPair.itemized.html) && text(cashPair.itemized.html).indexOf('Repair Estimate') === -1 && text(cashPair.customerTotal.html).indexOf('Repair Estimate') === -1);

  // The job decides the wording, not the mode switch alone (Joe, 2026-12-15). deposit-rule.js is not loaded in this
  // harness, so the plan stamped on the estimate is the only answer there is: a stamped Kentucky hold makes a Cash
  // estimate an insurance scope, and with no rule and no stamp the copy follows the estimate's own mode. No throw.
  const cashEstimate = Object.assign({}, estimate, { mode: 'cash' });
  const kyHold = { rule: 'insurance-ky', mode: 'insurance', kyHold: true, totalCents: 1825000, depositCents: 0 };
  const held = load(tenant, true).formatInsuranceScope(cashEstimate, Object.assign({}, meta, { depositPlan: kyHold }));
  ok('a Cash estimate with a stamped Kentucky hold plan (no rule loaded): the Itemized copy is the insurance scope', rendered(held.html) && held.title === 'Insurance Scope' && /Repair Estimate/.test(text(held.html)), held.title);
  ok('...the same stamp on the estimate itself counts too', load(tenant, true).formatInsuranceScope(Object.assign({}, cashEstimate, { depositPlan: kyHold }), meta).title === 'Insurance Scope');
  let bareErr = null, plain = null;
  try { plain = load(tenant, true).formatInsuranceScope(cashEstimate, meta); } catch (e) { bareErr = e; }
  ok('a Cash estimate with no rule loaded and no stamped plan: cash wording, and it does not throw', !bareErr && !!plain && rendered(plain.html) && plain.title === 'Itemized Estimate' && text(plain.html).indexOf('Repair Estimate') === -1, bareErr && bareErr.message);
  const ohHold = Object.assign({}, kyHold, { rule: 'cash-percent', mode: 'cash', kyHold: false, depositCents: 912500 });
  ok('a stamped plan that is not a Kentucky hold leaves a Cash estimate as a Cash estimate', load(tenant, true).formatInsuranceScope(cashEstimate, Object.assign({}, meta, { depositPlan: ohHold })).title === 'Itemized Estimate');

  // Another tenant with nothing set: never NBD's wording, rates or brand.
  const other = load({}, true).formatEstimatePair(estimate, meta);
  const oc = text(other.customerTotal.html);
  ok('other tenant copy rendered (gate for the negatives below)', rendered(other.customerTotal.html));
  ok('other tenant: no NBD name or rate leaks', !/No Big Deal|NBD|\$99/.test(oc));
  ok('other tenant: no invented change-order dollar figure', !/Standard rates:/.test(oc));

  // Plain language: what the homeowner reads must be readable by a homeowner (spec: AI-readability check, run as a
  // measured reading level instead of an AI call). Rate figures filled so the change-order text is the longest version.
  // Run on the standard wording and on the wording a roof that is not shingles gets.
  [['', []], ['non-shingle roof: ', [{ name: 'Standing seam panels', subcategory: 'metal' }]]].forEach(([tag, roofLines]) => {
    const sd = load({ paymentTerms: { deckingPerSheetCents: 9900 }, estimateScope: { changeOrderRates: { extraLayerPerSquareCents: 8500, fasciaPerLinearFootCents: 1400 } } }, true)
      .scopeData({ lines: roofLines, total: 18250 }, { measurements: { rawSqft: 2850 }, customer: { address: '1 Main St' } });
    ok(tag + 'the wording under test is the right one (gate)', /shingle/i.test(sd.subjectToConfirmation) === !tag && sd.included.some((i) => i.label === 'Fastening') === !!tag, sd.subjectToConfirmation);
    const strip = (x) => String(x).replace(/<[^>]+>/g, '');
    const full = [sd.oneLine, sd.subjectToConfirmation].concat(sd.included.map((i) => (i.label ? i.label + ': ' : '') + (i.text || ''))).concat(sd.notIncluded, [sd.changeOrders]).map(strip).join(' ');
    const syl = (w) => { w = w.toLowerCase().replace(/[^a-z]/g, ''); if (!w) return 0; if (w.length <= 3) return 1; w = w.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '').replace(/^y/, ''); const m = w.match(/[aeiouy]{1,2}/g); return m ? m.length : 1; };
    const words = full.split(/\s+/).filter(Boolean);
    const sents = full.split(/[.!?;]+\s/).filter((x) => x.trim());
    const grade = 0.39 * words.length / sents.length + 11.8 * words.reduce((a, w) => a + syl(w), 0) / words.length - 15.59;
    ok(tag + 'readability gate: the scope text has real content (not an empty pass)', words.length > 200 && sents.length > 10, words.length + ' words');
    ok(tag + 'reading level is grade 10 or lower (Flesch-Kincaid ' + grade.toFixed(1) + ')', grade <= 10, grade.toFixed(1));
    ok(tag + 'no sentence runs past 35 words', Math.max.apply(null, sents.map((x) => x.split(/\s+/).length)) <= 35);
    ok(tag + 'no insider shorthand or leaked placeholder text', !/\b(SQ|LF|RCV|ACV|O&P|R&R|Xactimate|TODO|undefined|NaN|null)\b|\[object/.test(full));
  });

  // scopeData is the ONE source of the scope text for the screen copies and the server-PDF payload. The builder stamps the
  // report's own area (reportSqft) where a report enters it; "(measured)" prints only while the estimate still holds it.
  {
    const UNDER = 'Underlayment is installed over the full deck, with ice and water barrier at the eaves, valleys and other vulnerable areas.';
    const sdOf = (measurements, extra) => load({}, true).scopeData({ lines: [], total: 18250 }, Object.assign({ measurements: measurements, customer: { address: '1 Main St' } }, extra || {}));
    const firstOf = (sd) => sd.included[0].label + ': ' + sd.included[0].text;
    const tiersMeta = { tiers: { good: { total: 10000 }, better: { total: 12000 }, best: { total: 14000 } } };
    ok('a report supplied the area: "Measured quantity: 28.5-square roof replacement (measured)."', firstOf(sdOf({ rawSqft: 2850, reportSqft: 2850 })) === 'Measured quantity: 28.5-square roof replacement (measured).', firstOf(sdOf({ rawSqft: 2850, reportSqft: 2850 })));
    ok('no report stamped (typed squares, or an estimate saved before the stamp): "Quantity: 28.5-square roof replacement."', firstOf(sdOf({ rawSqft: 2850 })) === 'Quantity: 28.5-square roof replacement.', firstOf(sdOf({ rawSqft: 2850 })));
    ok('the area changed after the report (the 2,000 template default against a 2,850 report): plain, at the number on the estimate', firstOf(sdOf({ rawSqft: 2000, reportSqft: 2850 })) === 'Quantity: 20-square roof replacement.', firstOf(sdOf({ rawSqft: 2000, reportSqft: 2850 })));
    ok('no measurement at all: no quantity line, report stamp or not', [{}, { reportSqft: 2850 }, { rawSqft: 0, reportSqft: 0 }].every(m => !sdOf(m).included.some(l => l.label.indexOf('uantity') > -1)));
    ok('the cover line is the same sentence whether or not there is a report, and never says "(measured)"', ['2850', '2000'].every(raw => sdOf({ rawSqft: Number(raw), reportSqft: 2850 }).oneLine === (Number(raw) / 100) + '-square roof replacement at 1 Main St')
      && sdOf({ rawSqft: 2850, reportSqft: 2850 }).oneLine === '28.5-square roof replacement at 1 Main St');
    // The package-table sentence is gone from every document. meta.tiers (a document with package cards) changes nothing.
    ok('a document with package cards (meta.tiers) gets no package-table sentence: the standard underlayment line, report or not',
      [{ rawSqft: 2850, reportSqft: 2850 }, { rawSqft: 2850 }].every(m => { const sd = sdOf(m, tiersMeta); const u = sd.included.find(l => /^Underlayment/.test(l.label)); return !!u && u.text === UNDER && !sd.included.some(l => /package table/i.test(l.text)); }));
    ok('...and the same scope text with or without meta.tiers', JSON.stringify(sdOf({ rawSqft: 2850, reportSqft: 2850 }, tiersMeta)) === JSON.stringify(sdOf({ rawSqft: 2850, reportSqft: 2850 })));
    // Form numbers are not part of the scope text: this change prints no NBD-2xx stamp and the word PRO appears nowhere in it.
    const scopeText = (sd) => [sd.oneLine, sd.subjectToConfirmation].concat(sd.included.map(l => l.label + ' ' + l.text), sd.notIncluded, [sd.changeOrders]).join(' | ');
    ok('the scope text names no NBD-2xx form number and never the word PRO, report or not', [{ rawSqft: 2850, reportSqft: 2850 }, { rawSqft: 2850 }].every(m => { const t = scopeText(sdOf(m, tiersMeta)); return t.length > 500 && !/NBD-2\d\d|Form NBD/.test(t) && !/\bPRO\b/.test(t); }));
  }

  // The scope file not loaded: the retail quote still renders, minus the new blocks.
  const bare = load({}, false).formatRetailQuote(estimate, meta);
  ok('without the module the quote still renders (gate)', rendered(bare.html));
  ok('without the module no new blocks print', !/What Is Included|Subject to confirmation/.test(text(bare.html)));
  // One change does not depend on the module: Warranty now prints before Payment Terms (it was the other way round).
  const bareH2 = (bare.html.match(/<h2>[^<]+<\/h2>/g) || []).map((h) => h.replace(/<[^>]+>/g, ''));
  ok('without the module the sections print in the new order: Warranty, then Payment Terms', bareH2.indexOf('Warranty') > 0 && bareH2.indexOf('Payment Terms') === bareH2.indexOf('Warranty') + 1, bareH2.join(' | '));

  section('server PDF: estimate.hbs prints the same scope data');
  {
    let Handlebars = null, RENDER = null;
    try {
      try { Handlebars = require(path.join(ROOT, 'functions/node_modules/handlebars')); } catch (_) { Handlebars = require('handlebars'); }
      RENDER = require(path.join(ROOT, 'functions/render-pdf.js'));
    } catch (e) { ok('functions/ deps load (handlebars, render-pdf.js)', false, e && e.message); }
    if (Handlebars && RENDER) {
      RENDER._registerPartialsOnce();
      RENDER._registerHelpersOnce();
      const EST = Handlebars.compile(fs.readFileSync(path.join(ROOT, 'functions/print/templates/estimate.hbs'), 'utf8'));
      const co = { footerName: 'Test Co', name: 'Test Co' };
      const base = { company: co, preparedFor: { name: 'Pat Homeowner' }, preparedBy: {}, projectMeta: [], summary: { headline: 'H' }, lines: [], total: 18250 };
      // Assertions run on the PARSED rendered document (visible text, real elements),
      // not on regexes over HTML: this is behaviour, not a source pin.
      const render = (payload) => parseTags('<div>' + EST(payload) + '</div>').$('div').text.replace(/\s+/g, ' ');
      const srv = (t) => /Pat Homeowner/.test(t);
      const sd = load({ paymentTerms: { deckingPerSheetCents: 9900 } }, true)
        .scopeData({ lines: [], total: 18250 }, { measurements: { rawSqft: 2850 }, customer: { address: '1 Main St' } });
      ok('scopeData returns one-line scope, lines, not-included, change orders', sd && /28\.5-square/.test(sd.oneLine) && sd.included.length > 5 && sd.notIncluded.length > 0 && /\$99 per sheet/.test(sd.changeOrders), JSON.stringify(sd).slice(0, 200));
      const jt = load({}, true, { estimateWarranty: () => ({ text: 'One-year workmanship warranty' }) });
      const jsd = jt.scopeData({ lines: [], total: 1 }, {});
      ok('scopeData for a non-roof job-template estimate is the SHORT block (no included list, no dollar rates)', jsd && jsd.included.length === 0 && jsd.notIncluded.length > 0 && !/\$/.test(jsd.changeOrders));
      ok('...and still returns data for a roofing estimate (gate for the short block above)', sd !== null && typeof sd.oneLine === 'string');
      const withScope = render(Object.assign({}, base, { scope: Object.assign({}, sd, { customerTotal: '$18,250' }) }));
      ok('server doc rendered (gate)', srv(withScope));
      ok('scope box: one-line scope, Customer Total, subject to confirmation', /28\.5-square/.test(withScope) && /Customer Total: \$18,250/.test(withScope) && /Subject to confirmation/.test(withScope), withScope.slice(0, 300));
      ok('included, not-included and change orders sections print', /What Is Included/.test(withScope) && /What Is Not Included/.test(withScope) && /Change Orders/.test(withScope) && /\$99 per sheet/.test(withScope));
      ok('sweeps line states the number', /2 times/.test(withScope));
      const without = render(base);
      ok('no scope in the payload: the PDF is as before (gate: rendered)', srv(without) && !/What Is Included|Change Orders|Customer Total:|Subject to confirmation/.test(without));
      const tierBase = Object.assign({}, base, { tiers: true, tierList: [{ name: 'Standard', subtitle: 's', total: 12000, features: ['f'], payLine: 'As low as $210/mo for 72 months' }] });
      const tierTxt = render(Object.assign({}, tierBase, { financeNote: 'Estimated payment, subject to credit approval. Not an offer of credit.' }));
      ok('server PDF: a tier card prints its monthly line and the disclaimer prints once', /As low as \$210\/mo/.test(tierTxt) && (tierTxt.match(/Not an offer of credit/g) || []).length === 1, tierTxt.slice(0, 200));
      ok('server PDF: no payLine or financeNote means neither prints', !/As low as|Not an offer of credit/.test(render(Object.assign({}, tierBase, { tierList: [{ name: 'Standard', subtitle: 's', total: 12000, features: ['f'] }] }))));
      const escapedDoc = parseTags('<div>' + EST(Object.assign({}, base, { scope: { oneLine: '<b>x</b>', subjectToConfirmation: 's', customerTotal: '$1', included: [], notIncluded: [], changeOrders: '' } })) + '</div>');
      ok('payload text is escaped, never raw HTML', escapedDoc.$$('b').length === 0 && /<b>x<\/b>/.test(escapedDoc.$('div').text));
    }
  }
}

section('Settings mapping (estimate-scope-settings.js): what the form writes');
{
  const win = { console: { log() {}, warn() {}, error() {} }, localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} }, setTimeout, clearTimeout,
    addEventListener() {}, document: { addEventListener() {}, getElementById() { return null; } }, location: { hostname: 'x' } };
  win.window = win;
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'docs/pro/js/estimate-scope-settings.js'), 'utf8'), vm.createContext(win));
  const fromForm = win._estimateScopeFromForm, toForm = win._estimateScopeToForm;
  const blank = { sweepPasses: '', extraLayer: '', fascia: '', notIncluded: '' };
  ok('mapping helpers loaded (gate)', typeof fromForm === 'function' && typeof toForm === 'function');
  ok('an untouched form writes nothing (a company that never opens it stores nothing)', fromForm(blank, {}).write === null && fromForm(blank, undefined).write === null);
  const filled = fromForm({ sweepPasses: '3', extraLayer: '$42.50', fascia: '9.75', notIncluded: 'Interior drywall\n\n  Paint   touch-ups \n' }, {});
  ok('filled boxes become integer cents, a sweep count and a clean list',
    filled.write && filled.write.magneticSweepPasses === 3 && filled.write.changeOrderRates.extraLayerPerSquareCents === 4250
    && filled.write.changeOrderRates.fasciaPerLinearFootCents === 975 && filled.write.notIncluded.join('|') === 'Interior drywall|Paint touch-ups', JSON.stringify(filled));
  ok('what it writes is what the estimate prints', /\$42\.50 per square/.test(S.changeOrderClause({ estimateScope: filled.write })) && /3 times/.test(S.resolveScopeLines({ estimateScope: filled.write }, {}).find(l => l.key === 'sweeps').text));
  ok('junk is an error and writes nothing, never a silent clear', /Extra layer/.test(fromForm({ ...blank, extraLayer: 'abc' }, { magneticSweepPasses: 3 }).error) && fromForm({ ...blank, extraLayer: 'abc' }, { magneticSweepPasses: 3 }).write === null);
  ok('zero, negative and out-of-range are errors', ['0', '-5', '1e3'].every(v => fromForm({ ...blank, fascia: v }, {}).error) && fromForm({ ...blank, sweepPasses: '11' }, {}).error && fromForm({ ...blank, sweepPasses: '2.5' }, {}).error);
  // The form holds the same rate bounds as firestore.rules (1 to 999999 cents). A value the rule would deny is stopped
  // at the box with a message that names it, instead of failing the whole Company Profile save.
  const rate = (v) => { const r = fromForm({ ...blank, extraLayer: v }, {}); return r.write ? r.write.changeOrderRates.extraLayerPerSquareCents : 'error: ' + r.error; };
  ok('dollars to cents is exact: 19.99, 42.5, 0.07, 1,200 and the most the rule allows', rate('19.99') === 1999 && rate('42.5') === 4250 && rate('0.07') === 7 && rate('1,200') === 120000 && rate('$9,999.99') === 999999,
    ['19.99', '42.5', '0.07', '1,200', '$9,999.99'].map(rate).join(' | '));
  ok('a rate above $9,999.99 is an error that names the box and the limit', ['10000', '10,000.00', '999999.99', '12345678'].every(v => /^error: Extra layer rate must be 9,999\.99 or less$/.test(rate(v))), ['10000', '10,000.00', '999999.99', '12345678'].map(rate).join(' | '));
  ok('a decimal comma is an error, never a hundred times the amount', ['85,00', '85,5', '1,20', ',5', '12,3456', '1,2,3'].every(v => /^error: Extra layer rate must be a dollar amount/.test(rate(v))), ['85,00', '85,5', '1,20', ',5', '12,3456', '1,2,3'].map(rate).join(' | '));
  const longLine = fromForm({ ...blank, notIncluded: 'Short line.\n' + 'x'.repeat(301) }, {});
  ok('a not-included line over 300 characters is an error and writes nothing', /300 characters/.test(longLine.error || '') && longLine.write === null, JSON.stringify(longLine).slice(0, 200));
  ok('a line of exactly 300 characters saves whole', fromForm({ ...blank, notIncluded: 'x'.repeat(300) }, {}).write.notIncluded[0].length === 300);
  ok('stored items that are not text do not reach the Settings box', toForm({ estimateScope: { notIncluded: ['Paint.', 1, { a: 1 }, null, 'Drywall.'] } }).notIncluded === 'Paint.\nDrywall.');
  const cleared = fromForm(blank, { magneticSweepPasses: 3, changeOrderRates: { extraLayerPerSquareCents: 4250 }, notIncluded: ['x'] });
  ok('emptying a stored value writes explicit nulls so it is cleared', cleared.write && cleared.write.magneticSweepPasses === null && cleared.write.changeOrderRates.extraLayerPerSquareCents === null && cleared.write.notIncluded === null, JSON.stringify(cleared));
  ok('...and a cleared sweep count falls back to the default, never "0"', /2 times/.test(S.resolveScopeLines({ estimateScope: cleared.write }, {}).find(l => l.key === 'sweeps').text));
  const back = toForm({ estimateScope: filled.write });
  ok('round trip: the form shows what was saved', back.sweepPasses === '3' && back.extraLayer === '42.50' && back.fascia === '9.75' && back.notIncluded === 'Interior drywall\nPaint touch-ups', JSON.stringify(back));
  ok('no estimateScope in the profile: every box is blank', JSON.stringify(toForm({})) === JSON.stringify(blank) && JSON.stringify(toForm(null)) === JSON.stringify(blank));
  // NBD defaults button: filled, never saved from here; shown to NBD's own owner/admin only.
  const d = win._estimateScopeNbdDefaults();
  const dc = fromForm({ ...blank, extraLayer: d.extraLayer, fascia: d.fascia }, {});
  ok('the defaults are $85 per square and $14 per foot, as whole cents', dc.write && dc.write.changeOrderRates.extraLayerPerSquareCents === 8500 && dc.write.changeOrderRates.fasciaPerLinearFootCents === 1400, JSON.stringify(dc));
  // nbd: the signed-in company IS the NBD platform tenant. brandLooksNbd: what the brand alone says (true for any
  // company that has not set a legal name yet). identityKnown false: company-profile.js has not answered yet.
  function shownFor(claims, nbd, brandLooksNbd, identityKnown) {
    const btn = { hidden: true }, note = { hidden: true };
    const w = { console: { log() {}, warn() {}, error() {} }, addEventListener() {}, location: { hostname: 'x' },
      _userClaims: claims, _user: { uid: 'u1' }, _isNbdBrandProfile: () => (brandLooksNbd === undefined ? nbd : brandLooksNbd),
      _isNbdPlatformTenant: identityKnown === false ? undefined : () => nbd,
      document: { addEventListener() {}, getElementById(id) { return id === 'cp_scope_nbdDefaults' ? btn : (id === 'cp_scope_nbdDefaultsNote' ? note : null); } } };
    w.window = w;
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'docs/pro/js/estimate-scope-settings.js'), 'utf8'), vm.createContext(w));
    shownFor.label = btn.textContent;
    return btn.hidden === false && note.hidden === false;
  }
  ok('NBD owner sees the defaults button', shownFor({}, true) === true);
  ok('NBD company admin sees it', shownFor({ role: 'company_admin', companyId: 'nbd' }, true) === true);
  ok('another company never sees it (gate: the NBD owner case above shows it)', shownFor({}, false) === false && shownFor({ role: 'company_admin', companyId: 'acme' }, false) === false);
  ok('a rep, viewer or manager at NBD does not see it', ['sales_rep', 'viewer', 'manager'].every(r => shownFor({ role: r, companyId: 'nbd' }, true) === false));
  ok('a company with no legal name yet (its brand still looks like NBD) never sees it', shownFor({}, false, true) === false && shownFor({ role: 'company_admin', companyId: 'acme' }, false, true) === false);
  ok('who is signed in is not known yet: hidden, whatever the brand says', shownFor({}, true, true, false) === false);
  // The two NBD rates are written on the button by the script, for NBD only. The page every company loads names no rate.
  ok('NBD owner: the button names the two rates it fills', shownFor({}, true) === true && shownFor.label === 'Fill NBD defaults ($' + d.extraLayer + ' per square, $' + d.fascia + ' per foot)', String(shownFor.label));
  ok('another company, and a company not known yet: the script writes no rate on the button', [shownFor({}, false), shownFor.label, shownFor({}, false, true), shownFor.label, shownFor({}, true, true, false), shownFor.label].every((v) => v === false || v === undefined));
  ok('more than 20 not-included lines are capped', fromForm({ ...blank, notIncluded: Array.from({ length: 30 }, (_, i) => 'item ' + i).join('\n') }, {}).write.notIncluded.length === 20);
}


section('job-template estimates: roof replacement gets the full block, everything else the short one');
{
  const ROWS = require(path.join(ROOT, 'docs/pro/js/customer-estimate-rows.js'));
  function loadJt(brandIsNbd) {
    const win = { NBDCustomerEstimateRows: ROWS, NBD_COMPANY_PROFILE_DEFAULTS: {}, _legal: () => ({ paymentTerms: { deckingPerSheetCents: 9900 } }),
      _brand: () => (brandIsNbd ? {} : { legalName: 'Acme Roofing', displayName: 'Acme Roofing', seal: 'ACME', docPrefix: 'ACME', colors: {} }),
      _isNbdBrandProfile: () => !!brandIsNbd };
    win.window = win;
    const ctx = vm.createContext(Object.assign(win, { console: { log() {}, warn() {}, error() {} }, document: undefined }));
    ['estimate-scope-standard.js', 'estimate-finalization.js'].forEach((f) => vm.runInContext(fs.readFileSync(path.join(ROOT, 'docs/pro/js', f), 'utf8'), ctx));
    return ctx.window.EstimateFinalization;
  }
  const mk = (id, title, kind) => ({ builder: 'template', sourceTemplates: [id], warrantyKind: kind, title: title, total: 950, lines: [{ name: title, category: 'labor', qty: 1, unit: 'EA', matCost: 100, labCost: 200 }] });
  const meta = { customer: { name: 'Pat Homeowner', address: '1 Main St' }, estimate: { number: 'T-1', date: '2026-12-09' } };
  const rendered = (h) => typeof h === 'string' && h.length > 500 && /<html/i.test(h) && /Pat Homeowner/.test(h);
  const F = loadJt(true);
  const repair = F.formatRetailQuote(mk('jt_rr_shingle_5', '5-Shingle Roof Repair', 'repair'), meta).html;
  const gutter = F.formatRetailQuote(mk('jt_gi_k5_seamless_full', 'Seamless Gutter Install', 'gutter_system'), meta).html;
  // The ids and kinds used in this section are ones the app ships. A made-up id only passed by luck of its prefix.
  const jtWin = {}; jtWin.window = jtWin;
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'docs/pro/js/job-templates-data.js'), 'utf8'), vm.createContext(jtWin));
  const kindOf = (id) => (jtWin.NBD_JOB_TEMPLATES.find((t) => t.id === id) || {}).warrantyKind;
  ok('the template ids and kinds used here are real', kindOf('jt_rr_shingle_5') === 'repair' && kindOf('jt_gi_k5_seamless_full') === 'gutter_system' && kindOf('jt_fr_asphalt_good') === 'roof' && kindOf('jt_sp_standing_seam_full') === 'roof',
    ['jt_rr_shingle_5', 'jt_gi_k5_seamless_full', 'jt_fr_asphalt_good', 'jt_sp_standing_seam_full'].map((id) => id + '=' + kindOf(id)).join(' '));
  [['repair', repair], ['gutter', gutter]].forEach(([n, h]) => {
    ok(n + ' template: rendered (gate)', rendered(h));
    const tx = text(h);
    ok(n + ' template: short block (not-included + change orders, no tear-off or dollar rate)', /What Is Not Included/.test(tx) && /Change Orders/.test(tx) && tx.includes(S.SHORT_CHANGE_ORDER_TEXT) && !/\$99|Magnetic|Nailing:|Underlayment and ice|What Is Included/.test(tx), tx.slice(0, 300));
    ok(n + ' template: cover line carries the template name and the total', /Pat Homeowner/.test(h) && /Subject to confirmation/.test(tx));
  });
  const full = F.formatRetailQuote(mk('jt_fr_asphalt_good', 'Full Roof Replacement', 'roof'), meta).html;
  ok('roof-replacement template: rendered (gate)', rendered(full));
  ok('roof-replacement template: full block (included list and the decking rate)', /What Is Included/.test(text(full)) && /\$99 per sheet/.test(text(full)));
  // A roof replacement that is not shingles keeps the full block, said in words that fit its roof.
  const includedOf = (h) => (text(h).split('What Is Included')[1] || '').split('What Is Not Included')[0];
  const metalEst = mk('jt_sp_standing_seam_full', 'Standing Seam Metal Roof', 'roof');
  metalEst.lines = [{ name: 'Standing seam metal panels', category: 'roofing', subcategory: 'metal', qty: 20, unit: 'SQ', matCost: 100, labCost: 200 }];
  const metal = F.formatRetailQuote(metalEst, meta).html;
  ok('metal roof-replacement template: rendered (gate)', rendered(metal));
  ok('metal roof-replacement template: the full block is there (gate)', /Tear-off:/.test(includedOf(metal)) && /\$99 per sheet/.test(text(metal)), includedOf(metal).slice(0, 200));
  ok('metal roof-replacement template: no shingle, starter or nailing wording in the block or its cover box', /Fastening:/.test(includedOf(metal)) && !/shingle|starter|Nailing:/i.test(includedOf(metal)) && /product color/.test(text(metal)) && !/shingle color/.test(text(metal)), includedOf(metal).slice(0, 600));
  ok('shingle roof-replacement template: the standard wording is unchanged', /Nailing: Shingles are fastened/.test(includedOf(full)) && /shingle color/.test(text(full)), includedOf(full).slice(0, 300));
  const otherTenant = loadJt(false).formatRetailQuote(mk('jt_rr_shingle_5', '5-Shingle Roof Repair', 'repair'), meta).html;
  ok('other tenant repair: rendered (gate)', rendered(otherTenant));
  ok('other tenant repair: no NBD form number leaks', !/NBD-2\d\d|Form NBD/.test(otherTenant));
  const short = S.SHORT_NOT_INCLUDED.join(' ') + ' ' + S.SHORT_SUBJECT_TO_CONFIRMATION_TEXT + ' ' + S.SHORT_CHANGE_ORDER_TEXT;
  const wds = short.split(/\s+/).filter(Boolean), sts = short.split(/[.!?;]+\s/).filter((x) => x.trim());
  const syl2 = (w) => { w = w.toLowerCase().replace(/[^a-z]/g, ''); if (!w) return 0; if (w.length <= 3) return 1; w = w.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '').replace(/^y/, ''); return (w.match(/[aeiouy]{1,2}/g) || []).length || 1; };
  const grade2 = 0.39 * wds.length / sts.length + 11.8 * wds.reduce((a, w) => a + syl2(w), 0) / wds.length - 15.59;
  ok('short-block wording is grade 10 or lower (' + grade2.toFixed(1) + ')', grade2 <= 10, grade2.toFixed(1));
}


section('estimated monthly payment (financingTiers: real APR only, whole cents)');
{
  ok('no tiers / apr 0 (lender sets the rate) -> nothing offered', S.financeOffer({}) === null && S.financeOffer({ financingTiers: [{ months: 60, apr: 0 }] }) === null && S.financeLine({ financingTiers: [{ months: 60, apr: 0 }] }, 18250) === '');
  ok('amortization: $18,250 at 9.99% for 60 months', S.monthlyPaymentCents(1825000, 9.99, 60) === 38767, S.monthlyPaymentCents(1825000, 9.99, 60));
  ok('whole-cent integer result', Number.isInteger(S.monthlyPaymentCents(1825000, 9.99, 60)));
  ok('the tier with the lowest payment wins; zero-APR tiers ignored', S.financeOffer({ financingTiers: [{ months: 12, apr: 7 }, { months: 60, apr: 0 }, { months: 36, apr: 8 }] }).months === 36);
  const T = (months, apr) => ({ months, apr });
  const two = { financingTiers: [T(60, 5), T(72, 25)] };
  ok('"As low as" is the lowest payment, not the longest term', S.financeOffer(two).months === 60 && S.financeLine(two, 18250) === 'As low as $344.40 a month for 60 months at 5% APR', S.financeLine(two, 18250));
  ok('...and it is never above any tier\'s own payment', [[T(12, 7), T(36, 8), T(120, 39)], [T(84, 12.5), T(24, 3)], [T(72, 25), T(60, 5)]].every(ts => {
    const o = S.financeOffer({ financingTiers: ts }), mine = S.monthlyPaymentCents(1825000, o.apr, o.months);
    return ts.every(t => mine <= S.monthlyPaymentCents(1825000, t.apr, t.months));
  }));
  ok('an APR that would print as 0% is not a real APR: nothing is offered', [0.001, 0.004, 1e-13, 1e-15].every(a => S.financeOffer({ financingTiers: [T(60, a)] }) === null && S.financeLine({ financingTiers: [T(60, a)] }, 18250) === ''));
  ok('the rate printed is the rate the payment was worked out at', S.financeOffer({ financingTiers: [T(60, 9.994)] }).apr === 9.99 && S.financeLine({ financingTiers: [T(60, 9.994)] }, 18250) === 'As low as $387.67 a month for 60 months at 9.99% APR', S.financeLine({ financingTiers: [T(60, 9.994)] }, 18250));
  ok('an APR or a term that is not a real number is refused (true, "0x10", [7], "60")', [T(60, true), T(60, '0x10'), T(60, [7]), T('60', 9), T(true, 9), T(60, '9.99')].every(t => S.financeOffer({ financingTiers: [t] }) === null));
  ok('APR 0 gives no payment', S.monthlyPaymentCents(1825000, 0, 60) === null && S.monthlyPaymentCents(1825000, -1, 60) === null);
  ok('an exact half cent rounds up ($500 at 0.18% for 1 month is 50007.5 cents)', S.monthlyPaymentCents(50000, 0.18, 1) === 50008, S.monthlyPaymentCents(50000, 0.18, 1));
  ok('a near-zero APR gives the plain split, never Infinity or a blank amount', [1e-12, 1e-13, 1e-300].every(a => S.monthlyPaymentCents(1825000, a, 60) === 30417), [1e-12, 1e-13, 1e-300].map(a => S.monthlyPaymentCents(1825000, a, 60)).join(', '));
  ok('out-of-range apr/months refused', S.financeOffer({ financingTiers: [{ months: 600, apr: 9 }, { months: 12, apr: 99 }, { months: 12.5, apr: 9 }] }) === null);
  ok('line text', S.financeLine({ financingTiers: [{ months: 60, apr: 9.99 }] }, 18250) === 'As low as $387.67 a month for 60 months at 9.99% APR', S.financeLine({ financingTiers: [{ months: 60, apr: 9.99 }] }, 18250));
  ok('a term of 1 reads "for 1 month", not "for 1 months"', S.financeLine({ financingTiers: [{ months: 1, apr: 9.99 }] }, 18250) === 'As low as $18,401.93 a month for 1 month at 9.99% APR'
    && / for 2 months at /.test(S.financeLine({ financingTiers: [{ months: 2, apr: 9.99 }] }, 18250)), S.financeLine({ financingTiers: [{ months: 1, apr: 9.99 }] }, 18250));
  ok('zero or negative total -> nothing', S.financeLine({ financingTiers: [{ months: 60, apr: 9.99 }] }, 0) === '');
  ok('disclaimer wording is the approved text', S.FINANCE_DISCLAIMER === 'Estimated payment, subject to credit approval. Not an offer of credit.');
  function loadFin(profile) {
    const win = { NBD_COMPANY_PROFILE_DEFAULTS: {}, _legal: () => profile, _brand: () => ({}), _isNbdBrandProfile: () => true };
    win.window = win;
    const ctx = vm.createContext(Object.assign(win, { console: { log() {}, warn() {}, error() {} }, document: undefined }));
    ['estimate-scope-standard.js', 'estimate-finalization.js'].forEach((f) => vm.runInContext(fs.readFileSync(path.join(ROOT, 'docs/pro/js', f), 'utf8'), ctx));
    return ctx.window.EstimateFinalization;
  }
  const est = { lines: [{ name: 'Tear-off', category: 'tearoff', qty: 1, unit: 'SQ', matCost: 0, labCost: 100 }], total: 18250 };
  const fm = { customer: { name: 'Pat Homeowner', address: '1 Main St' }, measurements: { rawSqft: 2850 }, estimate: { number: 'T-1', date: '2026-12-09' },
    tiers: { good: { total: 15000 }, better: { total: 18250 }, best: { total: 22000 } } };
  const ren = (h) => typeof h === 'string' && h.length > 500 && /Pat Homeowner/.test(h);
  // 2026-12-17: the line is off unless the company turns it on and names its partner (tests/monthly-payment-line-2026-12-17.test.js).
  const on = loadFin({ financingTiers: [{ months: 60, apr: 9.99 }], showMonthlyPaymentLine: true, financePartner: 'Example Lending' }).formatRetailQuote(est, fm).html;
  ok('tier cards render (gate)', ren(on) && /As low as/.test(on));
  ok('every tier card shows its own payment and the disclaimer prints once', (text(on).match(/As low as/g) || []).length === 3 && (text(on).match(/Not an offer of credit/g) || []).length === 1);
  const off = loadFin({ financingTiers: [{ months: 60, apr: 0 }] }).formatRetailQuote(est, fm).html;
  ok('lender-set rate (apr 0): tier cards render but print no payment or disclaimer', ren(off) && !/As low as|Not an offer of credit/.test(text(off)));
}

section('Settings words match what prints');
{
  const dash = parseTags(fs.readFileSync(path.join(ROOT, 'docs/pro/dashboard.html'), 'utf8'));
  const hintEl = dash.$('#cp_scope_hint');
  const hint = hintEl ? hintEl.text.replace(/\s+/g, ' ') : '';
  const blankSweeps = S.sweepPasses({ estimateScope: { magneticSweepPasses: null } });
  ok('a blank sweeps box still prints a number, and the hint says which one', blankSweeps > 0 && new RegExp('sweeps\\D*\\b' + blankSweeps + '\\b', 'i').test(hint), 'prints ' + blankSweeps + '; hint: ' + hint);
  ok('the sweeps placeholder is that same number', dash.$('#cp_scope_sweepPasses').attrs.placeholder === String(blankSweeps));
  const nbdBtn = dash.$('#cp_scope_nbdDefaults');
  ok('the page ships the NBD defaults button hidden, with no dollar figure in its label', !!nbdBtn && 'hidden' in nbdBtn.attrs && /NBD defaults/.test(nbdBtn.text) && !/[$\d]/.test(nbdBtn.text), nbdBtn && nbdBtn.text);
  ok('a blank rate prints no rate, and the hint says so of rates only', !/\$/.test(S.changeOrderClause({})) && /blank rate/i.test(hint) && !/states no number/i.test(hint), hint);
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);

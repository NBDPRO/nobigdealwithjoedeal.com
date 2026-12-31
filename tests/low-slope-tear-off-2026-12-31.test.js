/**
 * tests/low-slope-tear-off-2026-12-31.test.js — a two-ply low-slope price that
 * includes the tear-off, as on the paper estimate form (Joe, 2026-12-31).
 *
 * companyProfile.pricing.lowSlopeTearOff, off until a company ticks it. On, the
 * tear-off line of a NEW low-slope quote prints "Included" beside the two-ply
 * membrane. Saved estimates, rolled roofing, insurance scopes, other flat roofs
 * and a price somebody typed on the line are not touched.
 *
 * Every dollar figure here is an INVENTED test value, never a real rate.
 * Zero deps. Run: node tests/low-slope-tear-off-2026-12-31.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const world = require('./lib/estimate-world');
const PRO_JS = path.join(__dirname, '..', 'docs', 'pro', 'js');

let passed = 0, failed = 0;
function ok(name, cond, detail) { if (cond) passed++; else { failed++; console.log('  FAIL ' + name + (detail !== undefined ? ' - ' + JSON.stringify(detail) : '')); } }

const ID = 'jt_sp_modbit_lowslope', OFF = 1, ROOF = 2, TEAR = 'Tear off existing low-slope roofing', SAYS = TEAR + ', included in the roof price', TYPED = 40;
const M = { rawSqft: 1000, pitch: 1 };
function boot(on, nbd) {
  const w = world(nbd !== false);
  w._companyProfile = Object.assign({}, w._companyProfile, { pricing: on === undefined ? {} : { lowSlopeTearOff: on } });
  w._companyProfileLoaded = true;
  return w;
}
const pick = (choices, id) => [{ templateId: id || ID, itemChoices: choices || undefined }];
const price = (w, choices, over, id) => w.JobTemplates.resolveSelection(pick(choices, id), Object.assign({ taxOn: false, permit: false, measurements: M, measTyped: M }, over || {}));
const tear = (r) => r.lines.filter((l) => l.code === 'JT JTSPMODBITLOWSLOPE-1')[0];

for (const nbd of [true, false]) {
  const who = nbd ? 'NBD: ' : 'another company: ', on = boot(true, nbd), off = boot(undefined, nbd);
  const was = price(off), now = price(on);
  ok(who + 'off, the tear-off still needs a price of its own', off.JobTemplates.isUnpriced(tear(was)) && was.warnings.some((x) => /1 item need a cost/.test(x)), was.warnings);
  ok(who + 'on, it is inside the membrane\'s price', tear(now).fixedRetail === 0 && tear(now).costUnset === false && tear(now).tags.includes('in-roof-package') && !now.warnings.some((x) => /need a cost/.test(x)), [tear(now), now.warnings]);
  ok(who + 'the line says so, and off it reads as before', tear(now).name === SAYS && tear(was).name === TEAR, [tear(now).name, tear(was).name]);
  ok(who + 'and adds nothing to the total', now.totals.total === was.totals.total && now.totals.total > 0, [now.totals.total, was.totals.total]);
  ok(who + 'the crew still sees how much to tear off', tear(now).quantity === 11.5, tear(now).quantity);
  // A price typed on the line used to be the only way to save this quote: it is what the rule takes out.
  const typed = price(off, { [OFF]: { include: true, unitPriceOverride: TYPED } });
  ok(who + 'without the rule a typed tear-off price goes on top', typed.totals.subtotal > now.totals.subtotal && !off.JobTemplates.isUnpriced(tear(typed)), [typed.totals.subtotal, now.totals.subtotal]);
}

const on = boot(true), off = boot();
ok('only a real yes turns it on', ['yes', 1, 'true', null, false].every((v) => { const w = boot(v); return w.JobTemplates.isUnpriced(tear(price(w))); }));
ok('a price typed on the line still counts', price(on, { [OFF]: { include: true, unitPriceOverride: TYPED } }).totals.total === price(off, { [OFF]: { include: true, unitPriceOverride: TYPED } }).totals.total);
ok('a tear-off left off the quote stays off', tear(price(on, { [OFF]: { include: false } })) === undefined);
ok('rolled roofing is another price: its tear-off is still asked', on.JobTemplates.isUnpriced(tear(price(on, { [ROOF]: { include: true, brandCode: 'RFG ROLLED' } }))));
ok('no membrane on the quote, nothing to be inside of', on.JobTemplates.isUnpriced(tear(price(on, { [ROOF]: { include: false } }))));
ok('an insurance scope lists it as before', on.JobTemplates.isUnpriced(tear(price(on, null, { jobMode: 'insurance' }))));
for (const id of ['jt_sp_tpo_flat_full', 'jt_sp_epdm_flat_full', 'jt_rr_lowslope_patch', 'jt_fr_compact_home', 'jt_rr_pipe_boot_1']) {
  const a = price(on, null, {}, id), b = price(off, null, {}, id);
  ok(id + ' is priced as before', a.totals.total === b.totals.total && a.warnings.join() === b.warnings.join(), [a.totals.total, b.totals.total]);
}
// The build screen sends a choice for every line, prices left blank.
const all = on.JobTemplates.get(ID).items.map((it, index) => ({ index, include: true, qty: null, brandCode: null, unitPriceOverride: null, flatPrice: null }));
ok('the build screen\'s own choices work too', tear(price(on, all)).fixedRetail === 0);

// Saved, printed, reopened: the saved price holds whatever the box says later.
{
  const doc = Object.assign({ id: 'e1' }, on.JobTemplates.buildEstimatePayload(price(on), {}));
  const row = doc.rows.filter((r) => r.desc === SAYS)[0];
  ok('the saved row costs nothing and says it is included', !!row && row.fixedRetail === 0 && row.total === 0, doc.rows.map((r) => r.desc));
  const printed = on.NBDCustomerEstimateRows.buildDisplayRows(doc), line = printed.filter((r) => r.desc === SAYS)[0];
  ok('the customer copy lists it, at no charge, and still adds up', !!line && line.total === 0 && Math.round(printed.reduce((s, r) => s + r.total, 0) * 100) === Math.round(doc.grandTotal * 100), printed);
  const CHECK = require('../functions/doc-send-checks.js');
  const found = CHECK.estimateFindings({ text: 'x', rows: printed.map((r) => ({ desc: r.desc, total: '$' + r.total.toFixed(2) })), lines: [] }).filter((f) => f.code === 'zeroLine');
  ok('the check before sending does not stop on it', found.length === 0, found);
  const ES = require('../functions/crew-spanish.js');
  ok('the Spanish crew sheet still knows the line', ES.name(SAYS) !== '' && ES.name(SAYS) === ES.name(TEAR));
  for (const [who, w] of [['the box still ticked', on], ['the box cleared', boot(false)]]) {
    w._estimates = [doc];
    w.EstimateV2UI._test.rehydrateFromSaved('e1');
    w.EstimateV2UI.getState()._reopenedClean = false;
    const again = w.EstimateV2UI._test.effectiveEstimate();
    ok('reopened and edited with ' + who + ', the total holds', again.total === doc.grandTotal, [again.total, doc.grandTotal]);
  }
  // One saved before, with a tear-off price typed on it.
  const old = Object.assign({ id: 'e2' }, off.JobTemplates.buildEstimatePayload(price(off, { [OFF]: { include: true, unitPriceOverride: TYPED } }), {}));
  const w = boot(true);
  w._estimates = [old];
  w.EstimateV2UI._test.rehydrateFromSaved('e2');
  w.EstimateV2UI.getState()._reopenedClean = false;
  ok('one saved before the box was ticked keeps its tear-off price', w.EstimateV2UI._test.effectiveEstimate().total === old.grandTotal, [w.EstimateV2UI._test.effectiveEstimate().total, old.grandTotal]);
}

// Sent to the Estimate Builder: no unpriced line goes with it, and the rep is told.
{
  const has = (w) => { w.EstimateV2UI.addScopeEntries = undefined; const r = w.JobTemplates.insertIntoV2(pick(), { measurements: M }); return [r.entries.some((e) => /^JT JTSPMODBITLOWSLOPE-1$/.test(e.code)), r.warnings.some((x) => /inside your low-slope price/.test(x))]; };
  ok('the builder gets the membrane without a second tear-off', has(boot(true)).join() === 'false,true', has(boot(true)));
  ok('off, the builder gets the line as before', has(boot()).join() === 'true,false');
}

// Settings draws the box with the others.
{
  const made = {}, el = (id) => (made[id] = made[id] || { id, value: '', checked: false, dataset: {}, closest: () => ({ insertAdjacentHTML(_, h) { (h.match(/<input[^>]* id="[^"]+"/g) || []).forEach((x) => el(/id="([^"]+)"/.exec(x)[1])); } }) });
  ['cp_pricing_smallRoof_underSq', 'cp_pricing_smallRoof_amount', 'cp_pricing_minHouseSq'].forEach(el);
  const win = { _companyProfile: { pricing: {} } }; win.window = win;
  vm.runInNewContext(fs.readFileSync(path.join(PRO_JS, 'template-pricing-settings.js'), 'utf8'), { window: win, document: { getElementById: (id) => made[id] || null, addEventListener() {} }, console, Promise, setTimeout });
  const b = made.cp_pricing_lowSlopeTearOff;
  ok('Settings draws the box, unticked, and a save without it stores nothing', !!b && b.checked === false && !('lowSlopeTearOff' in win._templatePricingRead()));
  b.checked = true;
  ok('ticked, it is saved on its own', win._templatePricingRead().lowSlopeTearOff === true && !('wholeSquares' in win._templatePricingRead()));
  win._companyProfile = { pricing: { lowSlopeTearOff: true } }; win._templatePricingFill(win._companyProfile);
  b.checked = false;
  ok('unticked, it is cleared', win._templatePricingRead().lowSlopeTearOff === false);
}

console.log((failed ? 'FAIL' : 'PASS') + ' low-slope-tear-off: ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);

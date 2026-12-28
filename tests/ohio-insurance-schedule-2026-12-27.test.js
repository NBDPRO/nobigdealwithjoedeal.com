/**
 * tests/ohio-insurance-schedule-2026-12-27.test.js — NBD's Ohio insurance jobs
 * are paid on the signed agreement's schedule (Joe, 2026-12-27).
 *
 * WHY: the agreement (section 3, and section 7 for insurance jobs) says: over
 * $2,000, 50% of the contract price before work begins and the balance when the
 * work is complete; $2,000 or less, all of it when the work is complete. NBD Pro
 * printed "your deductible is due at signing" on the quote, contract, invoice,
 * deal page and portal of the same job.
 *
 * The per-surface table is tests/deposit-rule.test.js (needs functions/ deps).
 * This file needs none, and holds the edges of the change:
 *   1. the schedule, in the agreement's words, on an Ohio insurance job
 *   2. Kentucky: every plan is the same as before, field for field
 *   3. new documents only: an estimate stamped, signed or sent on the old terms
 *      keeps them on everything made from it, and the rep is told
 *   4. NBD only: another company's insurance jobs keep the deductible rule
 *   5. no other NBD Pro text still says an Ohio deductible is due at signing
 *   6. a cash deposit is due "before work begins" too, in Ohio, Kentucky and
 *      where the state cannot be read: same amounts; other companies and old
 *      papers keep "at signing"
 *   7. the deal page's "price was updated" box names the same date, and the
 *      claim playbook points to the payment schedule (Lincoln's F1, F4 to F6)
 *
 * Run: node tests/ohio-insurance-schedule-2026-12-27.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { loadInVm } = require('./lib/src-kit');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? ' — ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : '')); }
}

const OH = '1 Elm St, Cincinnati, OH 45202';
const KY = '1 Main St, Covington, KY 41011';
const COPIES = [['browser', require('../docs/pro/js/deposit-rule.js')], ['server', require('../functions/deposit-rule.js')]];
const { depositConfigFor } = require('../functions/tenant-ops-logic.js');

for (const [who, R] of COPIES) {
  console.log('\n' + who);
  const ins = (total, more) => R.compute(Object.assign({ total, mode: 'insurance', address: OH }, more));

  // 1. The schedule.
  const over = ins(2000.01, { deductible: 1000, acv: 1500 });
  ok('$2,000.01: 50% before work begins, the rest when the work is complete', over.depositCents === 100001 && over.balanceCents === 100000
    && over.rows.map((r) => r.due).join('|') === 'Before work begins|When the work is complete', over.rows);
  const at = ins(2000, { deductible: 1000, acv: 1500 });
  ok('$2,000.00: nothing before work, all of it when the work is complete', at.depositCents === 0
    && at.summary === 'The full contract price of $2,000 is due when the work is complete. Your $1,000 insurance deductible is your responsibility.', at.summary);
  const same = [{}, { deductible: 500 }, { deductible: 5000, acv: 9000 }, { deductible: 20000 }].map((m) => ins(12000, m).depositCents);
  ok('the deductible and the ACV never move it ($6,000 every time)', same.every((c) => c === 600000), same);
  for (const p of [over, at, ins(12000), ins(30000, { deductible: 5000 }), ins(12000, { overridePct: 0 }), ins(12000, { overrideAmount: 700 })]) {
    const text = [p.label, p.valueText, p.summary, p.terms].concat(p.rows.map((r) => r.label + ' ' + r.due)).join(' | ');
    ok(p.totalCents / 100 + ' ' + p.kind + ': names the deductible as the homeowner\'s, nothing "at signing", nothing waived',
      /insurance deductible is your responsibility\./.test(p.summary) && !/signing|waiv|reduc|absorb|no deposit/i.test(text), text);
    ok('…deposit + balance = total, and the rows foot', p.depositCents + p.balanceCents === p.totalCents
      && p.rows.reduce((s, r) => s + r.amountCents, 0) === p.totalCents);
  }

  // 2. Kentucky, against the same plan with the schedule switched off.
  const off = Object.assign({}, R.DEFAULTS, { INSURANCE_SCHEDULE: 0 });
  const kyJobs = [{ total: 15000, deductible: 2000, acv: 10500 }, { total: 15000 }, { total: 1500, deductible: 2000 },
    { total: 40000, deductible: 2000, overrideAmount: 9000 }];
  ok('Kentucky insurance jobs are the same plan, field for field', kyJobs.every((k) => {
    const j = Object.assign({ mode: 'insurance', address: KY }, k);
    return JSON.stringify(R.compute(j)) === JSON.stringify(R.compute(Object.assign({ config: off }, j)));
  }));
  ok('…and so is what a Kentucky invoice asks for', R.invoiceDeposit(R.compute({ total: 15000, mode: 'insurance', deductible: 2000, acv: 10500, address: KY })).depositCents === 1050000);
  ok('an insurance job whose state cannot be read is still held like Kentucky', R.compute({ total: 15000, mode: 'insurance', address: '' }).kyHold === true);

  // 6. Cash: the date changes, nothing else.
  const cashJobs = [{ total: 900 }, { total: 2000 }, { total: 12000 }, { total: 30000 }, { total: 30000, specialOrder: 4000 }, { total: 12000, overrideAmount: 700 }];
  const cash = (address, k, more) => R.compute(Object.assign({ mode: 'cash', address }, k, more));
  const undated = (p) => JSON.stringify(p).replace(/before work begins/gi, (m) => (m[0] === 'B' ? 'At signing' : 'at signing'));
  for (const [where, a] of [['Ohio', OH], ['Kentucky', KY], ['no readable state', '']]) {
    ok(where + ' cash: only "at signing" changes, to "before work begins"; every amount is the same',
      cashJobs.every((k) => undated(cash(a, k)) === undated(cash(a, k, { config: off })) && !/at signing/i.test(JSON.stringify(cash(a, k)))),
      cashJobs.map((k) => cash(a, k).summary));
  }
  const kyClaimCash = cash(KY, { total: 12000 }, { lead: { claimNumber: 'C-1', address: KY } });
  ok('…a Kentucky claim priced as cash is still held: nothing at signing', kyClaimCash.kyHold === true && kyClaimCash.depositCents === 0 && /^Nothing is due at signing/.test(kyClaimCash.summary), kyClaimCash.summary);
  ok('…the sentence', cash(OH, { total: 12000 }).summary === '50% deposit of $6,000 due before work begins; balance of $6,000 due on completion.', cash(OH, { total: 12000 }).summary);
  const oldCash = { grandTotal: 12000, mode: 'cash', addr: OH, depositPlan: R.toStored(cash(OH, { total: 12000 }, { priorCashTerms: true })) };
  ok('an estimate stamped "at signing" keeps it, and so does its deal page', /due at signing/.test(R.fromEstimate(oldCash).summary)
    && /due at signing/.test(R.fromEstimate(Object.assign({}, oldCash, { depositPlan: null, payTerms: R.payTermsOf(oldCash) })).summary));
  const newCash = Object.assign({}, oldCash, { depositPlan: R.toStored(cash(OH, { total: 12000 })), status: 'sent' });
  ok('one stamped "before work begins", then sent, keeps that', /due before work begins/.test(R.fromEstimate(newCash).summary) && R.payTermsOf(newCash) === 'contract');

  // 3. New documents only.
  const est = { grandTotal: 15000, mode: 'insurance', addr: OH, claim: { deductible: 2000, acv: 10500 } };
  const oldPlan = R.compute({ total: 15000, mode: 'insurance', deductible: 2000, acv: 10500, address: OH, priorInsuranceTerms: true });
  const stamped = Object.assign({}, est, { depositPlan: R.toStored(oldPlan) });
  const kept = R.fromEstimate(stamped);
  ok('an estimate stamped on the old terms keeps them, word for word', kept.summary === oldPlan.summary && kept.depositCents === 1050000, kept.summary);
  ok('…and the rep is told how to move it to the contract\'s schedule', /old insurance payment terms/.test(kept.repNote) && /Edit and save it/.test(kept.repNote), kept.repNote);
  ok('…the note never reaches the homeowner', !('repNote' in R.toStored(kept)) && !/old insurance/.test(JSON.stringify(R.toStored(kept))));
  for (const mark of [{ signatureStatus: 'signed' }, { signatureStatus: 'viewed' }, { status: 'sent' }, { sentAt: 1 }, { acceptedDealId: 'd1' }, { signedPrice: { fields: {} } }]) {
    ok('no stamp but ' + Object.keys(mark)[0] + ' ' + JSON.stringify(Object.values(mark)[0]) + ': the old terms stand', R.fromEstimate(Object.assign({}, est, mark)).rule === 'insurance');
  }
  const fresh = R.fromEstimate(est);
  ok('an unsent estimate with no stamp: the contract\'s schedule ($7,500)', fresh.rule === 'insurance-schedule' && fresh.depositCents === 750000);
  const saved = Object.assign({}, est, { depositPlan: R.toStored(fresh), signatureStatus: 'signed' });
  ok('…once stamped and signed, it keeps the contract\'s schedule', R.fromEstimate(saved).summary === fresh.summary && !R.keepsPriorInsuranceTerms(saved));
  ok('a sent CASH estimate with no stamp keeps "at signing"', R.fromEstimate({ grandTotal: 12000, mode: 'cash', addr: OH, status: 'sent' }).summary === '50% deposit of $6,000 due at signing; balance of $6,000 due on completion.');

  // 4. NBD only. The server passes another company's own config.
  for (const profile of [{}, { businessRules: { deposit: { noDepositUnderCents: 0, depositPct: 30, roundToCents: 100 } } }]) {
    const config = depositConfigFor('another-company', profile);
    const p = ins(12000, { deductible: 1000, config });
    ok('another company (' + (profile.businessRules ? 'its own deposit' : 'no rule set') + '): its insurance jobs keep the deductible rule', p.rule === 'insurance' && p.depositCents === 100000, p.rule);
    ok('…and its cash jobs keep "at signing"', !/before work begins/i.test(JSON.stringify(R.compute({ total: 12000, mode: 'cash', address: OH, config }))));
    ok('…its policy text too, with no note about NBD\'s contract', /the homeowner’s deductible is due at signing/.test(R.policyText(config))
      && !/old insurance payment terms/.test(R.fromEstimate(Object.assign({}, est, { status: 'sent' }), { config }).repNote));
  }
  ok('NBD\'s policy text states the schedule and leaves the Kentucky sentence alone',
    /Ohio insurance claims over \$2,000: 50% of the contract price is due before work begins and the balance is due when the work is complete\./.test(R.policyText())
      && /Kentucky insurance claims: nothing is due at signing/.test(R.policyText()) && !/deductible is due at signing/.test(R.policyText()));
}

// 5. Nothing else in NBD Pro says it. deposit-rule.js keeps the old wording for
// the estimates in 3 and the companies in 4.
console.log('\nno other text says it');
const texts = ['docs/pro/how-to.html', 'docs/pro/js/ask-joe-rules.js', 'docs/pro/js/company-profile.js', 'docs/pro/js/decision-engine.js',
  'docs/pro/js/doc-preflight.js', 'docs/pro/js/document-generator.js', 'docs/pro/js/document-generator-templates.js',
  'docs/pro/js/document-generator-library.js', 'docs/pro/js/invoice-pipeline.js', 'docs/pro/js/portal.js', 'docs/pro/js/close-board.js'];
const SAYS = /deductible(?: is|<\/strong>)?[^.\n]{0,60}\b(?:due )?at (?:contract )?signing/i;
for (const f of texts) {
  const hits = read(f).split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).filter((l) => SAYS.test(l.replace(/Kentucky[^.]*\./g, '')));
  ok(f, hits.length === 0, hits.map((h) => h.trim().slice(0, 160)));
}

// 7. The deal page's message, from the page's own function.
console.log('\nthe deal page and the claim playbook');
{
  const src = read('docs/pro/deal-room.js');
  const fn = src.slice(src.indexOf('let confirmed = null;'), src.indexOf('\n}\n', src.indexOf('function showPriceChanged')) + 3);
  const say = (j) => {
    const mk = () => ({ style: {}, kids: [], textContent: '', setAttribute() {}, appendChild(k) { this.kids.push(k); } });
    const box = mk();
    const document = { getElementById: (id) => (id === 'dealPriceChanged' ? box : null), createElement: mk };
    new Function('document', 'CONFIG', 'dropAddOns', 'updateFinancing', 'checkReady', 'formatCurrency', fn + '\nreturn showPriceChanged;')(
      document, { prices: {} }, () => {}, () => {}, () => {}, (n) => '$' + Number(n).toLocaleString('en-US'))(Object.assign({ tier: 'better', tierPrice: 12000 }, j));
    return box.kids[1].textContent;
  };
  ok('price updated, new terms: "$6,000 is due before work begins."', / \$6,000 is due before work begins\./.test(say({ depositDue: 6000, depositBeforeWork: true })), say({ depositDue: 6000, depositBeforeWork: true }));
  ok('…with nothing due: "Nothing is due before work begins."', /Nothing is due before work begins\./.test(say({ depositDue: 0, depositBeforeWork: true })));
  ok('…Kentucky insurance, another company, old terms: "at signing", as before', /\$6,000 is due at signing\./.test(say({ depositDue: 6000, depositBeforeWork: false })) && /Nothing is due at signing\./.test(say({ depositDue: 0 })));
  const play = read('docs/pro/js/decision-engine.js');
  const acv = play.slice(play.indexOf("id: 'acv-vs-rcv'"), play.indexOf("id: 'two-check-process'"));
  ok('the ACV / RCV playbook no longer asks for both checks to be signed over', !/endorse|get ACV now to start work/i.test(acv)
    && /You pay according to the payment schedule in your agreement\./.test(acv) && /For Ohio jobs over \$25,000, show the customer the separate payment schedule for that job\./.test(acv));
  // The second play, in the words Lincoln approved (Joe: "Yes do both", 6:19 PM).
  const win = loadInVm('docs/pro/js/decision-engine.js', { console: { log() {} } }).window;
  const two = win.DecisionEngine.findScenario('two-check-process');
  const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
  ok('the two-check play leaves the checks to the insurer and never asks for one to be signed over',
    two.tagline === 'Customer got two insurance checks and has questions' && !/endorse|deposits into our account/i.test(JSON.stringify(two)) && same(two.playbook, [
      'The insurer decides how many checks to send, when, and who they are payable to',
      'The customer pays according to the payment schedule in their agreement',
      'After completion, we send the customer the final invoice. The insurer decides whether it will release any recoverable depreciation',
      'If the mortgage company is on a check, the customer asks the mortgage company what it needs to release the money']), JSON.stringify(two));
  // The mortgage company tip, in Lincoln's words (2026-12-28): the customer deals with the mortgage company, not the rep.
  const mort = win.DecisionEngine.findScenario('mortgage-company-on-check');
  ok('the mortgage company tip leaves the check, the call and the timing to the customer and the mortgage company',
    !/endorse|deposit|loan number|cover letter|1\/3|2-4 weeks/i.test(JSON.stringify([mort.situation, mort.prompt, mort.playbook])) && same(mort.playbook, [
      'The customer calls their mortgage company and asks for the department that handles insurance checks',
      'The customer asks what the mortgage company needs. We give the customer the documents about our own work that it asks for. A lien waiver is not given until we have been paid and the payment has cleared.',
      'The customer follows the mortgage company\'s instructions for the check',
      'The mortgage company may want to inspect the work',
      'The mortgage company decides when and how it releases the money. The customer pays according to the payment schedule in their agreement',
      'Note what the customer tells you in the customer timeline']), JSON.stringify(mort));
}

console.log('\n' + (failed ? 'FAILED: ' : '') + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);

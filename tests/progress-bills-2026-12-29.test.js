#!/usr/bin/env node
/*
 * progress-bills-2026-12-29.test.js: billing stages on a job (flag progressBills, off).
 *
 * Runs functions/progress-bills.js itself on an in-memory Firestore, then the ordinary invoice rules on what it
 * wrote. Every name and amount is made up. Run: node tests/progress-bills-2026-12-29.test.js
 */
'use strict';
const fs = require('fs'), path = require('path');
const { adminDbOver } = require('./lib/supplement-callable-fake.js');
const { suite } = require('./lib/src-kit');
const { ok, section, done } = suite('Billing stages');
const PB = require('../functions/progress-bills.js')._test;
const D = require('../functions/deposit-draft-logic.js'), IFE = require('../functions/invoice-from-estimate.js'), PIF = require('../functions/paid-in-full.js'), CH = require('../functions/invoice-charge.js');
const UI = require('../docs/pro/js/progress-bills.js');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

const NOW = Date.UTC(2026, 11, 29, 17), DAY = 86400000;
const owner = { uid: 'own1', token: { role: 'company_admin', companyId: 'co-a' } };
const rep = { uid: 'rep1', token: { role: 'sales_rep', companyId: 'co-a' } };
const rep2 = { uid: 'rep2', token: { role: 'sales_rep', companyId: 'co-a' } };
const other = { uid: 'boss2', token: { role: 'company_admin', companyId: 'co-b' } };
// A made-up company: half up front over $2,000.
function world(o) {
  o = o || {};
  const price = o.price || 10000;
  const est = Object.assign({ companyId: 'co-a', userId: 'rep1', leadId: 'L1', jobId: 'J1', grandTotal: price, total: price, mode: 'cash', address: o.address || '1 Test St, Testville, IN 46000', createdAt: new Date(NOW - 9 * DAY) }, o.est);
  const lead = Object.assign({ companyId: 'co-a', userId: 'rep1', firstName: 'Pat', lastName: 'Sample', stage: 'install_in_progress', activeJobId: 'J1', primaryEstimateId: 'E1', address: est.address }, o.lead);
  const store = new Map([['estimates/E1', est], ['leads/L1', lead], ['leads/L1/jobs/J1', { companyId: 'co-a' }], ['companyProfile/co-a', { businessRules: { deposit: { noDepositUnderCents: 200000, depositPct: 50, roundToCents: 2500 } } }]]);
  Object.entries(o.docs || {}).forEach(([k, v]) => store.set(k, v));
  const db = adminDbOver(store);
  const call = (auth, data) => PB.run({ db, auth, nowMs: o.now || NOW, data: Object.assign({ leadId: 'L1', estimateId: 'E1' }, data) });
  return { store, call, invoices: () => [...store].filter(([k]) => k.startsWith('invoices/')).map(([k, v]) => Object.assign({ id: k.slice(9) }, v)) };
}
const no = async (p) => { try { await p; return ''; } catch (e) { return e.message || 'refused'; } };
const cents = (v) => Math.round(v * 100);
const T = (name, value, kind) => ({ name, value, kind: kind || 'pct' });
const REST = { name: 'Finished' };

(async () => {
  section('stages add up to the contract price, to the cent');
  {
    for (const price of [10000, 9999.99, 10000.01, 3333.33, 777.77]) {
      const w = world({ price });
      const v = await w.call(owner, { action: 'save', stages: [T('Materials delivered', 3333), T('Dry-in', 3333), REST] });
      ok(price + ': three stages make exactly the price', v.stages.reduce((s, x) => s + x.cents, 0) === cents(price) && v.contractCents === cents(price));
    }
    const w = world();
    ok('an amount and a share mix, the last is the rest', (await w.call(owner, { action: 'save', stages: [T('Materials delivered', 250050, 'amt'), T('Dry-in', 2500), REST] })).stages.map((s) => s.cents).join() === '250050,250000,499950');
    ok('stages past the price are refused', /leaves nothing/.test(await no(w.call(owner, { action: 'save', stages: [T('Materials delivered', 6000), T('Dry-in', 4000), REST] }))));
    ok('one stage is refused', /at least two/.test(await no(w.call(owner, { action: 'save', stages: [REST] }))));
    ok('a stage with no name is refused', /Name every/.test(await no(w.call(owner, { action: 'save', stages: [T(' ', 1000), REST] }))));
    ok('a half cent or a text amount is refused', /share or an amount/.test(await no(w.call(owner, { action: 'save', stages: [T('A', 10.5, 'amt'), REST] }))) && /share or an amount/.test(await no(w.call(owner, { action: 'save', stages: [T('A', '10%'), REST] }))));
    ok('markup in a name is dropped', (await w.call(owner, { action: 'save', stages: [T('<b>Dry-in</b>', 1000), REST] })).stages[0].name === 'b Dry-in /b');
    const p = UI.preview([{ kind: 'pct', text: '33.33' }, { kind: 'pct', text: '33.33' }, {}], 1000001);
    const s = await world({ price: 10000.01 }).call(owner, { action: 'save', stages: [T('A', 3333), T('B', 3333), REST] });
    ok('the screen\'s preview is the server\'s number', p.rows.map((r) => r.cents).join() === s.stages.map((x) => x.cents).join());
    ok('typed numbers read as typed', UI.hundredths('1,234.5') === 123450 && UI.hundredths('33.33%') === 3333 && UI.hundredths('$20') === 2000 && UI.hundredths('1.005') === null && UI.hundredths('') === null && UI.hundredths('-5') === null);
  }

  section('one invoice per stage, and the final one reconciles');
  {
    const w = world();
    await w.call(owner, { action: 'save', stages: [T('Materials delivered', 4000), T('Dry-in', 3000), REST] });
    ok('a stage the job has not reached is not billed', /confirm the job has reached/.test(await no(w.call(rep, { action: 'bill', stageId: 's1' }))) && !w.invoices().length);
    const a = await w.call(rep, { action: 'bill', stageId: 's1', reached: true });
    const inv = w.invoices()[0];
    ok('the invoice is for that stage only, a draft, nothing sent', w.invoices().length === 1 && inv.id === a.invoiceId && inv.total === 4000 && inv.balanceDue === 4000 && inv.status === 'draft' && inv.sentAt === null && inv.stripePaymentLink === null);
    ok('its one line says what it is', inv.items.length === 1 && inv.items[0].description === 'Progress payment: Materials delivered' && inv.kind === 'progress' && inv.companyId === 'co-a' && inv.jobId === 'J1');
    ok('a pay link would charge exactly that', CH.chargeDueNow(inv).chargeCents === 400000);
    const again = await Promise.all([1, 2, 3].map(() => w.call(rep, { action: 'bill', stageId: 's1', reached: true })));
    ok('a repeat tap opens the same invoice', again.every((r) => r.invoiceId === a.invoiceId && r.reused) && w.invoices().length === 1);
    ok('the last stage waits for the others', /Bill the other stages first/.test(await no(w.call(rep, { action: 'bill', stageId: 's3', reached: true }))));
    await w.call(rep, { action: 'bill', stageId: 's2', reached: true });
    const f = await w.call(rep, { action: 'bill', stageId: 's3', reached: true });
    const fin = w.invoices().find((i) => i.id === f.invoiceId);
    ok('the last stage is the job\'s final invoice', f.final && fin.kind === 'final' && fin.id === D.finalDraftInvoiceId('L1', 'J1') && fin.total === 3000);
    ok('it credits the stages, by the right words', fin.items.filter((i) => i.credit).map((i) => i.description + i.total).join('|') === 'Less invoice billed-4000|Less invoice billed-3000');
    ok('every bill together is the contract price', w.invoices().reduce((s, i) => s + cents(i.total), 0) === 1000000);
    ok('a second tap on the last stage opens it', (await w.call(rep, { action: 'bill', stageId: 's3', reached: true })).invoiceId === f.invoiceId && w.invoices().length === 3);
    const v = await w.call(rep, { action: 'get' });
    ok('nothing is left to bill', v.leftCents === 0 && v.billedCents === 1000000 && v.finalId === f.invoiceId && v.stages[2].invoiceId === f.invoiceId);
    ok('install day makes no second final invoice', D.decideFinalDraft({ leadId: 'L1', lead: w.store.get('leads/L1'), est: w.store.get('estimates/E1'), estimateId: 'E1', invoices: w.invoices(), jobs: [{ id: 'J1' }], nowMs: NOW }).action === 'use_existing');
    ok('stages can\'t be changed after the final invoice', /final invoice for this job is already made/.test(await no(w.call(owner, { action: 'save', stages: [T('A', 1000), REST] }))));
  }
  {
    const w = world();
    await w.call(owner, { action: 'save', stages: [T('Materials delivered', 4000), T('Dry-in', 3000), REST] });
    const a = await w.call(rep, { action: 'bill', stageId: 's1', reached: true });
    w.store.get('invoices/' + a.invoiceId).status = 'void';
    const b = await w.call(rep, { action: 'bill', stageId: 's1', reached: true });
    ok('a voided stage invoice can be made again, under a new id', b.invoiceId !== a.invoiceId && !b.reused && w.invoices().filter((i) => i.status !== 'void').length === 1);
    w.store.delete('invoices/' + b.invoiceId);
    const c = await w.call(rep, { action: 'bill', stageId: 's1', reached: true });
    ok('so can a deleted one', c.invoiceId !== b.invoiceId && w.store.has('invoices/' + c.invoiceId));
  }

  section('never more than the contract less what is billed');
  {
    const w = world();
    await w.call(owner, { action: 'save', stages: [T('Materials delivered', 4000), T('Dry-in', 3000), REST] });
    w.store.set('invoices/hand', { leadId: 'L1', companyId: 'co-a', jobId: 'J1', status: 'sent', total: 5000, amountPaid: 0, createdAt: new Date(NOW) });
    ok('an invoice made by hand stops the stages until they are saved again', /outside these stages/.test(await no(w.call(rep, { action: 'bill', stageId: 's1', reached: true }))) && w.invoices().length === 1);
    const v = await w.call(owner, { action: 'save', stages: [{ id: 's1', name: 'Materials delivered', kind: 'pct', value: 3000 }, { id: 's3', name: 'Finished' }] });
    ok('saved again, it is counted as a stage of its own', v.stages.map((s) => s.name + s.cents).join() === 'Earlier invoice500000,Materials delivered300000,Finished200000' && v.leftCents === 500000);
    ok('a billed stage can\'t be dropped', /already has an invoice/.test(await no(w.call(owner, { action: 'save', stages: [T('Other', 1000), REST] }))));
    ok('the stages can\'t be taken off once one is billed', /already has an invoice/.test(await no(w.call(owner, { action: 'clear' }))));
  }
  {
    const w = world({ docs: { 'invoices/whole': { leadId: 'L1', companyId: 'co-a', jobId: 'J1', status: 'draft', total: 10000, depositAmount: 5000, amountPaid: 0, autoDraft: { kind: 'deposit_on_sign' }, createdAt: new Date(NOW) } } });
    ok('a job already invoiced whole keeps that invoice', /whole contract price.*void that invoice first.*Nothing was changed/.test(await no(w.call(owner, { action: 'save', stages: [T('A', 1000), REST] }))) && !w.store.has('leads/L1/progress_plans/E1'));
    w.store.get('invoices/whole').amountPaid = 5000;
    ok('with money on it, it says to keep using it', /Money is recorded on it/.test(await no(w.call(owner, { action: 'save', stages: [T('A', 1000), REST] }))));
  }
  {
    const w = world();
    await w.call(owner, { action: 'save', stages: [T('A', 4000), REST] });
    w.store.get('estimates/E1').grandTotal = w.store.get('estimates/E1').total = 8000;
    ok('a price that moved stops billing', /contract price is \$8,000.00 and the stages were saved at \$10,000.00/.test(await no(w.call(rep, { action: 'bill', stageId: 's1', reached: true }))));
  }
  {
    const co = (c) => ({ label: 'Change', cents: c, signed: true, at: new Date(NOW) });
    const w = world({ lead: { changeOrders: [co(50000)] } });
    await w.call(owner, { action: 'save', stages: [T('A', 6000), REST] });
    await w.call(rep, { action: 'bill', stageId: 's1', reached: true });
    const f = await w.call(rep, { action: 'bill', stageId: 's2', reached: true });
    ok('a signed change order that adds is on the final invoice, once', w.store.get('invoices/' + f.invoiceId).total === 4500 && w.invoices().reduce((s, i) => s + cents(i.total), 0) === 1050000);
    const w2 = world({ lead: { changeOrders: [co(-700000)] } });
    await w2.call(owner, { action: 'save', stages: [T('A', 4000), REST] });
    ok('one that takes money off lowers what a stage may bill', /only \$3,000.00 of the contract is left/.test(await no(w2.call(rep, { action: 'bill', stageId: 's1', reached: true }))) && !w2.invoices().length);
    const w3 = world({ docs: { 'supplements/S1': { parentEstimateId: 'E1', companyId: 'co-a', status: 'approved', supplementTotal: 900 } } });
    await w3.call(owner, { action: 'save', stages: [T('A', 4000), REST] });
    await w3.call(rep, { action: 'bill', stageId: 's1', reached: true });
    ok('with an insurance supplement, the final invoice goes through Create Invoice', (await w3.call(rep, { action: 'bill', stageId: 's2', reached: true })).useInvoicePath === true && w3.invoices().length === 1);
  }

  section('money before work begins stays the deposit rule\'s');
  {
    const first = (o) => Object.assign(T('Deposit', 1000), { before: true }, o);
    const w = world();
    const v = await w.call(owner, { action: 'get' });
    ok('the most that can be due first comes from the deposit rule', v.maxFirstCents === 500000);
    ok('more is refused', /most that can be due before work begins on this job is \$5,000.00/.test(await no(w.call(owner, { action: 'save', stages: [first({ value: 5001 }), REST] }))));
    ok('a stage named like a deposit has to say so', /reads like money before work begins/.test(await no(w.call(owner, { action: 'save', stages: [T('Down payment', 1000), REST] }))));
    ok('only the first stage can be due then', /Only the first stage/.test(await no(w.call(owner, { action: 'save', stages: [T('A', 1000), first(), REST] }))));
    await w.call(owner, { action: 'save', stages: [first(), T('Dry-in', 3000), REST] });
    const d = await w.call(rep, { action: 'bill', stageId: 's1' }), inv = w.store.get('invoices/' + d.invoiceId);
    ok('it is a deposit invoice', inv.kind === 'deposit' && inv.total === 1000 && PIF.isDepositInvoice(inv) && IFE.planJobInvoice(1000000, w.invoices(), 'J1', {}).credits[0].label === 'Less deposit invoiced');
    const small = world({ price: 1500 });
    ok('a job at the threshold or less has none', (await small.call(owner, { action: 'get' })).maxFirstCents === 0 && /Nothing is due before work begins/.test(await no(small.call(owner, { action: 'save', stages: [first(), REST] }))));
    const oh = world({ price: 40000, address: '1 Test St, Testville, OH 45000' });
    ok('Ohio\'s cap holds', (await oh.call(owner, { action: 'get' })).maxFirstCents === 400000 && /\$4,000.00/.test(await no(oh.call(owner, { action: 'save', stages: [first({ value: 1500 }), REST] }))));
    ok('the signing-day draft steps aside when stages are set, and only then', (() => {
      const x = { leadId: 'L1', event: 'contract_signed', sourceId: 'doc_1', lead: w.store.get('leads/L1'), est: w.store.get('estimates/E1'), estimateId: 'E1', nowMs: NOW, existingInvoices: [] };
      return D.decideDepositDraft(Object.assign({}, x, { billingStages: true })).reason === 'billing_stages' && D.decideDepositDraft(x).action === 'create';
    })());
  }
  {
    const ky = { address: '1 Test St, Testville, KY 40000', lead: { jobType: 'insurance', claimNumber: 'TEST-1' }, est: { mode: 'insurance', claim: { deductible: 1000, acv: 6000 } } };
    const w = world(ky), v = await w.call(owner, { action: 'get' });
    ok('Kentucky insurance: nothing can be due first', v.ky && v.maxFirstCents === 0 && /Kentucky insurance job/.test(await no(w.call(owner, { action: 'save', stages: [Object.assign(T('Deposit', 1000), { before: true }), REST] }))));
    await w.call(owner, { action: 'save', stages: [T('Dry-in', 4000), REST] });
    ok('and no stage is billed before the insurer decides', /Record the insurer's written decision/.test(await no(w.call(rep, { action: 'bill', stageId: 's1', reached: true }))) && !w.invoices().length);
    w.store.get('leads/L1').carrierDecisionAt = new Date(NOW - 40 * DAY);
    const b = await w.call(rep, { action: 'bill', stageId: 's1', reached: true });
    ok('after the window it can be, still marked for the pay link hold', w.store.get('invoices/' + b.invoiceId).kyInsuranceHold === true);
  }

  section('the signed contract');
  {
    const w = world({ lead: { contractSignedAt: new Date(NOW - DAY), docOverrides: { contract: { paymentSchedule: 'Half to start, the rest when done.' } } } });
    const before = JSON.stringify([w.store.get('estimates/E1'), w.store.get('leads/L1')]);
    const st = [T('Dry-in', 4000), REST];
    const r = await w.call(owner, { action: 'save', stages: st });
    ok('stages that ask for money it does not are held until somebody says they checked it', r.needsAck && /no payment then/.test(r.message) && /recorded for this signed job before work begins is \$5,000.00/.test(r.message) && !w.store.has('leads/L1/progress_plans/E1'));
    const v = await w.call(owner, { action: 'save', stages: st, ack: true });
    ok('its schedule is shown with the stages', v.contract.signed && v.contract.rows.length === 2 && v.contract.text === 'Half to start, the rest when done.' && v.warnings.length === 2 && /What the signed contract says/.test(UI.html({ view: v })));
    ok('nothing on the contract, the estimate or the customer changed', JSON.stringify([w.store.get('estimates/E1'), w.store.get('leads/L1')]) === before);
    await w.call(owner, { action: 'clear' });
    ok('two stages that say what it says need no confirming', !(await w.call(owner, { action: 'save', stages: [Object.assign(T('Deposit', 5000), { before: true }), REST] })).needsAck);
  }

  section('who can');
  {
    const w = world();
    ok('a rep can\'t set the stages', /owner or the office/.test(await no(w.call(rep, { action: 'save', stages: [T('A', 1000), REST] }))));
    ok('another company, and a rep on somebody else\'s estimate, are refused', /can't bill this job/.test(await no(w.call(other, { action: 'get' }))) && /can't bill this job/.test(await no(w.call(rep2, { action: 'get' }))));
    ok('an estimate from another customer is refused', /can't bill this job/.test(await no((w.store.set('estimates/E2', Object.assign({}, w.store.get('estimates/E1'), { leadId: 'L9' })), w.call(owner, { action: 'get', estimateId: 'E2' })))));
    ok('no client rule names the stages', !/progress_plans/.test(read('firestore.rules')));
    const src = read('functions/progress-bills.js');
    ok('app check, the ghost guard, the viewer check, then the flag', /enforceAppCheck: true[\s\S]*wrapCallable\([\s\S]*assertNotViewer\(auth\.token\)[\s\S]*flagForUid\(db, auth\.uid, \{ flag: FLAG_NAME \}\)/.test(src));
  }

  section('paid stages do not close the job');
  {
    const lead = { companyId: 'co-a', userId: 'rep1' }, S = (id, kind, status, total) => ({ id, leadId: 'L1', companyId: 'co-a', jobId: 'J1', estimateId: 'E1', kind, status, total, amountPaid: status === 'paid' ? total : 0, balanceDue: status === 'paid' ? 0 : total });
    const a = S('a', 'progress', 'paid', 4000), b = S('b', 'progress', 'sent', 3000), f = S('f', 'final', 'paid', 3000);
    ok('one paid stage does not', PIF.invoiceSettlesJob(a, lead, [a]).reason === 'progress_invoice');
    ok('nor does the final one while a stage is owed, or was never sent', PIF.invoiceSettlesJob(f, lead, [a, b, f]).settles === false && PIF.invoiceSettlesJob(f, lead, [a, S('b', 'progress', 'draft', 3000), f]).settles === false);
    ok('the last money in does, whichever invoice it lands on', PIF.invoiceSettlesJob(S('b', 'progress', 'paid', 3000), lead, [a, S('b', 'progress', 'paid', 3000), f]).settles === true && PIF.invoiceSettlesJob(f, lead, [a, S('b', 'progress', 'paid', 3000), f]).settles === true);
  }

  section('switched off, and the screen');
  {
    const ui = read('docs/pro/js/customer-tasks-ui.js');
    ok('the button is behind the flag', /NBDFlags\.enabled\('progressBills'\)[\s\S]{0,200}Billing stages<\/button>/.test(ui));
    const v = { contractCents: 100000, billedCents: 0, leftCents: 100000, maxFirstCents: 0, warnings: [], notes: [], canEdit: false, contract: { signed: false, rows: [] }, stages: [{ id: 's1', name: '<i>x</i>', cents: 100000, status: 'open' }] };
    ok('names are escaped, and a rep gets no Change stages', !/<i>x/.test(UI.html({ view: v })) && !/Change stages/.test(UI.html({ view: v })));
    ok('a billed row goes back by id alone', JSON.stringify(UI.payload([{ id: 's1', billed: true, name: 'x', cents: 5 }, { id: 's2', name: 'Finished' }])) === '[{"id":"s1"},{"name":"Finished","before":false,"id":"s2"}]');
  }
  {
    // The real screen on a stand-in page, talking to the real server file.
    const w = world({ docs: { 'supplements/S1': { parentEstimateId: 'E1', companyId: 'co-a', status: 'approved', supplementTotal: 900 } } });
    const els = {}, listen = {}, opened = [], made = [];
    const el = () => ({ dataset: {}, classList: { add() {} }, addEventListener(t, f) { listen[t] = f; }, remove() { delete els.pbOverlay; }, set innerHTML(h) { this.h = h; if (/id="pbBody"/.test(h)) els.pbBody = el(); }, get innerHTML() { return this.h; } });
    const W = { _user: { uid: 'own1' }, _customerEstimates: [{ id: 'E1', leadId: 'L1' }], nbdConfirm: async () => true, __importFunctions: async () => ({ getFunctions: () => ({}), httpsCallable: () => async (d) => ({ data: await w.call(owner, d) }) }),
      NBDCustomerInvoices: { review: (id) => opened.push(id), fromEstimate: async (id) => { made.push(id); return 'from_' + id; } },
      document: { getElementById: (id) => els[id] || null, createElement: el, body: { appendChild(x) { els[x.id] = x; } }, querySelector: () => null } };
    require('vm').runInNewContext(read('docs/pro/js/progress-bills.js'), { window: W });
    const tick = () => new Promise((r) => setTimeout(r, 15));
    const press = async (pb, id) => { const t = { dataset: { pb, id } }; listen.click({ target: { closest: () => t } }); await tick(); };
    const type = (row, f, value) => listen.input({ target: { dataset: { pbF: f }, value, closest: () => ({ dataset: { row } }) } });
    W.NBDProgressBills.open('L1'); await tick();
    ok('it opens on the job\'s estimate and offers to set stages up', /Set up stages/.test(els.pbBody.innerHTML) && /\$10,000.00/.test(els.pbBody.innerHTML));
    await press('edit'); type(0, 'name', 'Dry-in'); type(0, 'text', '40'); await press('save');
    ok('what is typed is what is saved', /Dry-in/.test(els.pbBody.innerHTML) && w.store.get('leads/L1/progress_plans/E1').stages.map((s) => s.cents).join() === '400000,600000');
    await press('bill', 's1');
    ok('one press makes the draft and opens it', opened.length === 1 && w.store.has('invoices/' + opened[0]));
    W.NBDProgressBills.open('L1'); await tick(); await press('bill', 's2');
    ok('the last stage of a job with a supplement goes through Create Invoice', made.join() === 'E1' && opened[1] === 'from_E1');
  }
  done();
})().catch((e) => { console.error(e); process.exit(1); });

#!/usr/bin/env node
/*
 * job-packet-2026-12-26.test.js: who gets a paid-job packet and what is on it
 * (J-056): functions/job-packet.js, docs/pro/js/job-packet.js and the packet
 * half of docs/pro/js/warranty-cert.js. The printed pages are read back in
 * tests/job-packet-real-pdf-2026-12-26.test.js. All data is made up.
 */
'use strict';
const path = require('path');
const vm = require('vm');
const { suite, read } = require('./lib/src-kit');
const W = require('./lib/job-packet-world.js');
const J = require('../functions/job-packet.js');
const UI = require('../docs/pro/js/job-packet.js');
const { ok, section, done } = suite('Paid-job packet');

class HttpsError extends Error { constructor(code, m) { super(m); this.code = code; } }
const inv = (id, more) => Object.assign({ id, leadId: 'l', companyId: 'co', status: 'paid', balanceDue: 0, total: 1000, amountPaid: 1000, estimateId: 'e', createdAt: W.at('2026-09-01'), paidAt: W.at('2026-09-05'), payments: [{ amount: 1000, at: W.at('2026-09-05'), method: 'zelle' }] }, more);
const money = (invoices, more) => J.money(Object.assign({ lead: { companyId: 'co', userId: 'own' }, leadId: 'l', jobs: [], estimates: [], invoices }, more));

(async () => {
  section('Only a job that is paid in full');
  const no = (name, re, invoices, more) => { const m = money(invoices, more); ok(name, re.test(m.refuse || ''), JSON.stringify(m)); };
  no('no invoice', /no sent invoice/, []);
  no('only a draft', /no sent invoice/, [inv('a', { status: 'draft', payments: [], amountPaid: 0 })]);
  no('something still owed', /\$250\.00 is still owed on Invoice 7/, [inv('a'), inv('b', { status: 'partial', invoiceNumber: '7', balanceDue: 250 })]);
  no('only the deposit has been billed', /Only the deposit/, [inv('a', { kind: 'deposit', estimateId: null })]);
  no('billed less than the job is worth', /\$1,000\.00, and the job’s value is \$5,000\.00/, [inv('a', { estimateId: null })], { lead: { companyId: 'co', jobValue: 5000 } });
  no('a bank payment still clearing', /still clearing/, [inv('a', { achPending: { amountCents: 100000 } })]);
  no('marked paid, payments short', /add up to \$400\.00 of \$1,000\.00/, [inv('a', { amountPaid: 400, payments: [{ amount: 400, at: 1, method: 'cash' }] })]);
  no('a reversed payment', /add up to \$0\.00/, [inv('a', { amountPaid: 0, payments: [{ amount: 1000, at: W.at('2026-09-05'), method: 'check' }, { amount: -1000, at: W.at('2026-09-05'), method: 'check' }] })]);
  no('a refund', /refund or a correction/, [inv('a', { refunds: [{ amount: 100, status: 'succeeded' }] })]);
  ok('a failed refund, or a dispute that was won, holds nothing up', !money([inv('a', { refunds: [{ amount: 100, status: 'failed' }, { amount: 1000, status: 'won' }] })]).refuse);

  section('The money adds up, to the cent');
  const adds = (name, m) => { const r = J.receipt(m, { preparedFor: {}, preparedBy: {} }, 0), c = (v) => Math.round(v * 100);
    ok(name + ': total less payments is the balance', c(r.contractTotal) - r.credits.reduce((s, x) => s + c(x.amountAbs), 0) - c(r.priorPayments) - c(r.amount) + c(r.overpaid) === 0 && r.balanceRemaining === 0, JSON.stringify(r)); return r; };
  const two = Object.entries(W.invoices('co')).map(([id, v]) => Object.assign({ id }, v, { leadId: 'l' }));
  const m2 = money(two), r2 = adds('a deposit and a final invoice', m2);
  ok('the deposit is counted once: the job is $8,400', m2.totalCents === 840000 && m2.paidCents === 840000 && r2.totalLabel === 'Job total');
  ok('the last payment is the headline, the earlier one a line', r2.amount === 5400 && /^Check, September 3, 2026$/.test(r2.credits[0].label));
  ok('no card processor id on the paper', !/pi_madeup/.test(JSON.stringify(r2)));
  const gone = money([two[1]]);
  adds('a deposit whose invoice is gone', gone);
  ok('its credit goes back on the total', gone.totalCents === 840000 && gone.credits[0].cents === 300000);
  const odd = money([inv('a', { total: 1000.1, amountPaid: 1000.1, payments: [{ amount: 333.37, at: 1, method: 'cash' }, { amount: 333.36, at: 2, method: 'cash' }, { amount: 333.37, at: 3, method: 'mystery' }] })]);
  ok('an unknown way of paying reads Payment', adds('three odd payments', odd).payment.method === 'Payment');
  ok('paid over the total is said', adds('an overpayment', money([inv('a', { amountPaid: 1050, payments: [{ amount: 1050, at: 1, method: 'cash' }] })])).overpaid === 50);
  adds('marked paid with no payment list', money([inv('a', { payments: null })]));
  const many = Array.from({ length: 12 }, (_, i) => ({ amount: 100, at: i + 1, method: 'cash' }));
  ok('a long list folds into one line', adds('twelve payments', money([inv('a', { total: 1200, amountPaid: 1200, payments: many })])).priorPayments === 1100);
  ok('a second copy of the same invoice, linked from outside, is not counted twice', money([inv('a', { invoiceNumber: 'X-1' }), inv('b', { source: 'external', externalNumber: 'x-1' })]).totalCents === 100000);

  section('Only this job');
  const signed = Object.assign({ id: 'e' }, W.estimate('co'), { leadId: 'l', signedPrice: { totalCents: 100000, fields: {} } });
  const old = inv('o', { invoiceNumber: '3', estimateId: null, total: 600, amountPaid: 600, createdAt: W.at('2024-05-01'), payments: [{ amount: 600, at: 1, method: 'cash' }] });
  const m3 = money([old, inv('a')], { estimates: [signed] });
  ok('an old repair paid before this job was signed is left out, and the rep is told', m3.totalCents === 100000 && /Invoice 3 was paid before/.test(m3.warnings.join()));
  ok('a signed price that doesn’t match the invoices is pointed out', /signed estimate is \$8,400\.00 and the invoices add up to \$1,000\.00/.test(money([inv('a')], { estimates: [Object.assign({}, signed, { signedPrice: { totalCents: 840000, fields: {} } })] }).warnings.join()));
  const jobs = [{ id: 'j1' }, { id: 'j2' }];
  no('two jobs, none picked', /Pick the job/, [inv('a', { jobId: 'j1' })], { jobs });
  no('two jobs and an invoice tied to neither', /isn’t tied/, [inv('a', { jobId: 'j1' }), inv('b', { estimateId: null })], { jobs, jobId: 'j1' });
  const mj = money([inv('a', { jobId: 'j1' }), inv('b', { jobId: 'j2', status: 'sent', balanceDue: 900, estimateId: 'e2' })], { jobs, jobId: 'j1' });
  ok('one job paid, the other not: the paid one gets its packet', mj.totalCents === 100000 && mj.jobId === 'j1');
  ok('another company’s invoice on the same customer never counts', money([inv('a'), inv('b', { companyId: 'x', total: 9 })]).totalCents === 100000);

  section('Who may make one');
  const { db, docs } = W.world();
  const ctx = (rep, more) => Object.assign({ db, uid: rep.uid, token: rep.token, companyId: rep.token.companyId, company: { isNbd: rep.token.companyId === W.NBD, footerName: 'Sample Roofing LLC' }, bucketName: W.BUCKET, HttpsError, nowMs: Date.parse('2026-12-26T12:00:00Z'),
    mayOpen: async (_d, t, u, l) => l.userId === u || (['manager', 'company_admin'].includes(t.role) && t.companyId === l.companyId) || t.role === 'admin' }, more);
  const code = async (ask, c) => { try { await J.prepare(ask, c); return 'made'; } catch (e) { return e.code; } };
  ok('a manager of the company can', await code({ leadId: 'lead2' }, ctx(W.rep('co'))) === 'made');
  ok('another company cannot', await code({ leadId: 'lead2' }, ctx(W.rep('evil'))) === 'permission-denied');
  ok('a platform admin cannot print it on their own letterhead', await code({ leadId: 'lead2' }, ctx(W.rep(W.NBD, 'admin'))) === 'permission-denied');
  ok('a rep who doesn’t have the customer cannot', await code({ leadId: 'lead2' }, ctx(W.rep('co', 'sales_rep'))) === 'permission-denied');
  ok('a company with no name set is told to add it', await code({ leadId: 'lead2' }, ctx(W.rep('co'), { company: { footerName: '' } })) === 'failed-precondition');
  ok('a path instead of an id is refused', await code({ leadId: 'a/b' }, ctx(W.rep('co'))) === 'invalid-argument');
  const check = await J.prepare({ leadId: 'lead2', check: true }, ctx(W.rep('co')));
  ok('a check gives the money and prints nothing', check.facts.total === '$8,400.00' && check.facts.estimateId === 'e2' && !check.parts);
  docs.get('leads/lead2').deleted = true;
  ok('a deleted customer has none', await code({ leadId: 'lead2' }, ctx(W.rep('co'))) === 'not-found');
  docs.get('leads/lead2').deleted = false;

  section('What it says');
  const p = await J.prepare(W.ask('lead2', { prefix: 'SRL', warranty: Object.assign({ evil: 'x', owner: 'Someone else' }, W.otherWarranty()), photos: W.photos(7).concat({ url: 'https://evil.example/x.png', phase: 'after' }) }), ctx(W.rep('co')));
  const text = JSON.stringify([p.cover, p.parts]);
  ok('nothing about the claim, the damage or the job type', !W.PRIVATE.test(text), (text.match(W.PRIVATE) || [])[0]);
  ok('the customer is the record’s, not the caller’s', !/Someone else|evil/.test(text) && p.parts[1].payload.owner === 'Pat Sample');
  ok('a stranger’s packet carries no NBD', !/NBD|No Big Deal|Joe Deal|nobigdeal/i.test(text.replace(new RegExp(W.BUCKET.replace(/\./g, '\\.'), 'g'), '')));
  const again = await J.prepare(W.ask('lead2', { prefix: 'SRL', warranty: W.otherWarranty() }), ctx(W.rep('co')));
  ok('the same job keeps the same numbers', again.number === p.number && again.parts[1].payload.certNumber === p.parts[1].payload.certNumber && /^SRL-WC-\d{5}$/.test(p.parts[1].payload.certNumber));
  const w = (more) => code(W.ask('lead2', { warranty: Object.assign({}, W.otherWarranty(), more) }), ctx(W.rep('co')));
  ok('no install date, no certificate', await w({ installDate: '' }) === 'failed-precondition');
  ok('an install date in the future is refused', await w({ installDate: '2027-03-01' }) === 'failed-precondition');
  ok('damage is not the work', await w({ work: 'Hail damage' }) === 'failed-precondition');
  ok('a certificate number is kept only when it is the one on file', p.parts[1].payload.certNumber !== 'X-1' && (await J.prepare(W.ask('lead2', { warranty: Object.assign({ certNumber: 'FAKE-1' }, W.otherWarranty()) }), ctx(W.rep('co')))).parts[1].payload.certNumber !== 'FAKE-1');
  const cap = (caption, l) => J.photos([{ url: W.photoUrl(1), phase: 'after', caption, location: caption }], l || W.lead(), W.BUCKET).sections[0].photos[0];
  ok('a caption or place that names the customer’s carrier is dropped', cap('Approved by Example Mutual').caption === '' && cap('Approved by Example Mutual').location === '' && cap('State Farm photo', { insCarrier: 'State Farm Insurance Co.' }).caption === '' && cap('New roof', { insCarrier: '' }).caption === 'New roof');
  const notOurs = (more) => code(W.ask('lead2', { warranty: Object.assign({}, W.otherWarranty(), more) }), ctx(W.rep('co')));
  ok('the server refuses NBD’s warranty terms for another company', (await Promise.all([W.nbdWarranty(), { pledgeLine: 'Our pledge' }, { laborYears: 10 }, { isElite: true }, { tierTerms: 'NBD will return' }].map(notOurs))).every((c) => c === 'failed-precondition') && await notOurs({}) === 'made');
  docs.get('leads/lead2').warranty = { certNumber: 'SRL-1' };
  const filed = await J.prepare(W.ask('lead2', { warranty: Object.assign({ certNumber: 'SRL-1' }, W.otherWarranty()) }), ctx(W.rep('co')));
  delete docs.get('leads/lead2').warranty;
  ok('“recorded on file” only for the certificate that is on file', filed.parts[1].payload.unfiled === false && filed.parts[1].payload.certNumber === 'SRL-1' && p.parts[1].payload.unfiled === true);
  ok('no more photos than the limit', J.photos(Array.from({ length: 60 }, () => ({ url: W.photoUrl(1), phase: 'after' })), {}, W.BUCKET).count === J.MAX_PHOTOS);

  section('The certificate’s words come from the estimate that was paid for');
  const page = (cfg, brand, more) => {
    const win = { ...more, _brand: () => brand, document: { getElementById: () => null } }; win.window = win;
    const box = vm.createContext({ window: win, document: win.document, console, setTimeout });
    ['customer-estimate-rows', 'tenant-rules'].concat(cfg ? ['roof-systems', 'estimate-config'] : [], 'warranty-cert').forEach((f) => vm.runInContext(read('docs/pro/js/' + f + '.js'), box, { filename: f }));
    return win;
  };
  const nbd = { legalName: 'No Big Deal Home Solutions' }, E = (more) => Object.assign({ id: 'e', leadId: 'l', rows: [{ code: 'X', name: 'GAF Timberline HDZ shingles' }] }, more);
  const words = (win, est) => { win._customerEstimates = [est]; return win._wcForPacket({ id: 'l', damageType: 'Hail' }, est); };
  const HAIL = { code: 'RFG 240-TAMKO-HAIL', name: 'TAMKO HailGuard (Class 4, tested beyond)' }, HDZ = { code: 'RFG 240-GAF-HDZ', name: 'GAF Timberline HDZ' }, EPDM = { code: 'RFG EPDM 60', name: 'EPDM Rubber Roofing 60mil' };
  const R = (tier, ...rows) => E({ tier, rows: rows.length ? rows : [tier === 'beyond' ? HAIL : HDZ] });
  for (const [tier, years] of [['economy', 1], ['good', 5], ['better', 10], ['best', 20], ['beyond', 20]]) {
    const a = words(page(false, nbd), R(tier)), b = words(page(true, nbd), R(tier));
    ok(`${tier}: ${years} year${years > 1 ? 's' : ''}, the same on the customer page as where the price settings load`, a.laborYears === years && JSON.stringify(a) === JSON.stringify(b) && a.workmanshipLine.includes(String(years)), JSON.stringify([a, b]));
  }
  const n = page(false, nbd);
  ok('the work is the roof, never the damage type', words(n, E({ tier: 'good' })).work === 'Roof replacement');
  ok('an estimate that names no package gets no certificate', words(n, E({})).none === true);
  ok('a repair with no warranty ticked gets none either', words(n, E({ workKind: 'repair', tier: 'good' })).noWarranty === true);
  const other = words(page(false, { legalName: 'Sample Roofing LLC' }), E({ tier: 'better' }));
  // Lincoln's check of the warranty page, 2026-12-26.
  const mfg = (est) => words(n, est).manufacturerLine, PLUS = /GAF System Plus Limited Warranty/;
  ok('GAF System Plus is subject to registration, never said to be registered', ['good', 'better', 'best'].every((t) => /\(subject to registration with GAF;/.test(mfg(R(t)))) && !PLUS.test(mfg(R('economy'))) && !PLUS.test(mfg(R('beyond', HDZ))));
  ok('tearing off GAF shingles, or a GAF starter, on another roof brings no System Plus', !PLUS.test(mfg(R('better', EPDM, { code: '', name: 'Tear off GAF shingles' }))) && !PLUS.test(mfg(R('better', { code: 'RFG METAL-SS24', name: 'Standing Seam Metal 24ga Steel' }, { code: '', name: 'GAF starter shingles' }))) && !/System Plus/.test(mfg(R('better', EPDM, { code: 'WAR SYSP-GAF', name: 'GAF System Plus Limited Warranty' }))));
  ok('a roof that is part GAF, part rubber says which part System Plus covers', /terms apply\)\. Applies only to the GAF shingles and qualifying GAF accessories; other roof sections carry their own manufacturer’s warranty\.$/.test(mfg(R('better', HDZ, EPDM))) && !/Applies only/.test(mfg(R('better'))));
  const flatEco = words(n, R('economy', EPDM));
  ok('a rubber roof is never called shingles', /installed materials; no system warranty/.test(flatEco.manufacturerLine) && /The installed materials carry/.test(flatEco.tierTerms) && !/shingle/i.test(flatEco.manufacturerLine + flatEco.tierTerms) && flatEco.notRoof === true && words(n, R('economy')).notRoof === false);
  const hail = words(n, R('beyond')), noHail = [R('beyond', HDZ), R('beyond', EPDM), R('beyond', { code: 'X', name: 'Roof' })].map((e) => words(n, e));
  ok('Beyond names HailGuard only when the estimate lists it, and keeps its 20 years either way', /HailGuard/.test(hail.tierLabel) && /HailGuard/.test(hail.tierTerms) && /HailGuard/.test(hail.manufacturerLine) && hail.isBeyond && noHail.every((w) => !/HailGuard/i.test(JSON.stringify(w)) && !w.isBeyond && w.isElite && w.laborYears === 20 && /20 years/.test(w.tierTerms)), JSON.stringify(noHail));
  const swapped = E({ tier: 'better', rows: [HDZ], signedAt: 1, signedPrice: { totalCents: 100, fields: { tier: 'better', rows: [EPDM] } } });
  ok('the materials are the ones signed for, not a later edit', !PLUS.test(mfg(swapped)), mfg(swapped));
  ok('a shingle named only in the line’s description is read', PLUS.test(mfg(E({ tier: 'better', rows: [{ code: 'RFG X', desc: 'GAF Timberline HDZ shingles' }] }))));
  const noName = words(page(false, {}, { _userClaims: { companyId: 'other' } }), R('better'));
  ok('a company with no name set is not taken for NBD', noName.laborYears === 0 && !/NBD|Pledge|10|System Plus/.test(JSON.stringify(noName)), JSON.stringify(noName));
  const gutters = { warrantyKind: 'gutter_system', builder: 'template', tierApplies: false, name: 'Gutters', warrantyParts: [{ name: 'Gutters', kind: 'gutter_system' }], rows: [] };
  ok('gutters: NBD’s 5 years for NBD; another company with no words of its own gets no certificate', words(n, E(gutters)).laborYears === 5 && words(page(false, { legalName: 'Sample Roofing LLC' }), E(gutters)).noWarranty === true, JSON.stringify(words(n, E(gutters))));
  ok('another company never gets NBD’s pledge, years or terms', other.laborYears === 0 && !/NBD|Pledge|10/.test(JSON.stringify(other)), JSON.stringify(other));

  section('The dialog');
  ok('the install date comes from the record', UI.installDay({ stageHistory: [{ to: 'install_complete', timestamp: '2026-10-01' }] }) === '2026-10-01' && UI.installDay({ installCompletedAt: W.at('2026-09-20') }) === '2026-09-20');
  ok('and is left empty when nothing says, never today', UI.installDay({}) === '');
  ok('a second job doesn’t borrow the first one’s date', UI.installDay({ activeJobId: 'j1', installCompletedAt: W.at('2026-09-20') }, { id: 'j2' }) === '');
  const now = { tier: 'elite', workmanshipLine: 'a', manufacturerLine: 'b', pledgeLine: '' };
  ok('a certificate on file that names another package stops the warranty page', UI.filedCert({ tier: 'standard', certNumber: '1' }, now).mismatch === true);
  ok('the same certificate keeps its number and date', (() => { const f = UI.filedCert(Object.assign({ certNumber: 'C1', installDate: '2026-10-01', work: 'Hail damage' }, now), now); return f.same && f.certNumber === 'C1' && f.work === ''; })());
  const pics = UI.pickPhotos([{ id: 1, u: 'a', phase: 'before' }, { id: 2, u: 'b', phase: 'after' }, { id: 3, u: 'c', phase: 'after', jobId: 'j2' }, { id: 4, u: '', phase: 'after' }], { imageUrl: (x) => x.u, max: 1, jobId: 'j1' });
  ok('finished work is picked first; another job’s photos and unready ones are out', pics.length === 2 && !pics[0].on && pics[1].on);
  ok('when the rep has shared photos, only those start picked', UI.pickPhotos([{ u: 'a', phase: 'after' }, { u: 'b', sharedWithHomeowner: true }], { imageUrl: (x) => x.u }).map((x) => x.on).join() === 'false,true');
  ok('an AI caption and a caption that is only the damage type are dropped', UI.pickPhotos([{ u: 'a', aiCaption: 'Hail bruising', damageType: 'hail_damage', caption: 'Hail damage' }], { imageUrl: (x) => x.u, caption: (x) => x.caption || x.aiCaption }).every((x) => x.caption === ''));
  done();
})().catch((e) => { console.error(e); process.exit(1); });

#!/usr/bin/env node
/*
 * job-commissions-2026-12-29.test.js: commissions on an approved job profit sheet (flag jobCommissions, off).
 *
 * Runs functions/job-commissions.js itself on an in-memory Firestore, and compares its sheet with the browser's Job
 * Profit files on the same records. Every name and figure is made up. Run: node tests/job-commissions-2026-12-29.test.js
 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const { suite } = require('./lib/src-kit');
const { ok, section, done } = suite('Job commissions');
const C = require('../functions/job-commissions.js')._test, L = require('../functions/job-commissions-logic.js'), UI = require('../docs/pro/js/commissions.js');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

const NOW = Date.UTC(2026, 11, 29, 17), DAY = 86400000, TS = (n) => ({ toMillis: () => n, toDate: () => new Date(n) }), at = (d) => TS(NOW - d * DAY);
/** A small admin Firestore over a Map: where ==, array-contains and dotted fields, and a transaction that writes all or nothing. */
function fakeDb(store) {
  const pick = (v, f) => f.split('.').reduce((o, k) => (o == null ? o : o[k]), v);
  const query = (p, ws) => ({ where: (f, op, v) => query(p, ws.concat([[f, op, v]])), get: async () => { if (store.down && store.down === p) throw new Error('down');
    return { docs: [...store].filter(([k, v]) => k.startsWith(p + '/') && k.slice(p.length + 1).indexOf('/') === -1 && ws.every(([f, op, x]) => (op === '==' ? pick(v, f) === x : (pick(v, f) || []).includes(x)))).map(([k, v]) => ({ id: k.split('/').pop(), data: () => v })) }; } });
  const doc = (p) => ({ path: p, collection: (n) => col(p + '/' + n), get: async () => ({ exists: store.has(p), data: () => store.get(p) }), set: async (d) => { store.set(p, d); }, delete: async () => { store.delete(p); } });
  const col = (p) => Object.assign(query(p, []), { doc: (id) => doc(p + '/' + id) });
  return { collection: col, runTransaction: async (fn) => { const w = []; const r = await fn({ get: (x) => x.get(), set: (x, d) => w.push([x.path, d]) }); w.forEach(([p, d]) => store.set(p, d)); return r; } };
}
// Contract 10,000. Collected 10,000. Costs 4,000 and 2,000. Profit 4,000.
function world(o) {
  o = o || {};
  const store = new Map([
    ['companies/co-a/members/a@x', { uid: 'rep1', name: 'Ari Sample', role: 'sales_rep', status: 'active' }], ['companies/co-a/members/b@x', { uid: 'rep2', name: 'Bo Sample', role: 'sales_rep', status: 'active' }], ['companies/co-a/members/v@x', { uid: 'view1', name: 'Vi', role: 'viewer' }],
    ['leads/A', Object.assign({ companyId: 'co-a', userId: 'rep1', firstName: 'Pat', lastName: 'Customer', stage: 'closed', stageRole: 'won', activeJobId: 'j1' }, o.lead)], ['leads/A/jobs/j1', { title: 'Roof' }],
    ['estimates/e1', Object.assign({ companyId: 'co-a', userId: 'rep1', leadId: 'A', jobId: 'j1', total: 10000, grandTotal: 10000, signatureStatus: 'signed', status: 'signed', createdAt: at(60) }, o.est)],
    ['invoices/i1', Object.assign({ companyId: 'co-a', createdBy: 'rep1', leadId: 'A', jobId: 'j1', estimateId: 'e1', status: 'paid', total: 10000, balanceDue: 0, payments: [{ amount: 10000, at: at(10), method: 'check' }], createdAt: at(40) }, o.inv)],
    ['expenses/x1', { companyId: 'co-a', userId: 'own1', leadId: 'A', category: 'materials', costType: 'direct', amountCents: 400000, date: at(30), supplier: 'Sample Supply' }],
    ['expenses/x2', { companyId: 'co-a', userId: 'own1', leadId: 'A', category: 'subcontractor', costType: 'direct', amountCents: 200000, date: at(30), supplier: 'Sample Crew' }],
    ['expenses/other', { companyId: 'co-b', userId: 'z', leadId: 'A', category: 'materials', costType: 'direct', amountCents: 999900, date: at(30) }]]);
  Object.entries(o.docs || {}).forEach(([k, v]) => store.set(k, v));
  const db = fakeDb(store), as = (uid, isOwner) => (data) => C.run({ db, uid, companyId: 'co-a', isOwner, nowMs: store.now || NOW, data });
  return { store, own: as('own1', true), rep: as('rep1', false), rep2: as('rep2', false) };
}
const no = async (p) => { try { await p; return ''; } catch (e) { return e.message || 'refused'; } };
const P = (basis, n) => (basis === 'flat' ? { basis, flatCents: n } : { basis, bp: n });
async function approve(w, people) { const j = await w.own({ action: 'job', leadId: 'A' }); return w.own({ action: 'approve', leadId: 'A', sig: j.sheet.sig, people: people || [{ uid: 'rep1', shareBp: 10000 }] }); }
const lines = (w) => (w.store.get('companies/co-a/commission_jobs/A') || { lines: [] }).lines;

(async () => {
  section('the sheet is the Job Profit screen\'s own');
  {
    ok('the two server copies are byte-identical', read('functions/job-stack-logic.js') === read('docs/pro/js/layouts/job-stack-logic.js') && read('functions/job-statement.js') === read('docs/pro/js/job-statement.js'));
    const page = { console: { log() {}, warn() {}, error() {} }, Date, addEventListener() {}, setTimeout, clearTimeout, document: { addEventListener() {} } };
    page.window = page; vm.createContext(page);
    ['customer-estimate-rows', 'invoice-pipeline', 'collected-revenue', 'external-invoice', 'job-statement', 'job-cost-audit-logic', 'margin-floor', 'layouts/profit-logic', 'layouts/job-stack-logic'].forEach((f) => vm.runInContext(read('docs/pro/js/' + f + '.js'), page, { filename: f }));
    const screen = (w) => {
      const all = (n) => [...w.store].filter(([k, v]) => k.startsWith(n + '/') && k.split('/').length === 2 && v.leadId === 'A' && v.companyId === 'co-a').map(([k, v]) => Object.assign({ id: k.split('/')[1] }, v));
      const RV = page.NBDRevenue, invs = all('invoices'), lead = Object.assign({ id: 'A' }, w.store.get('leads/A')), costs = all('expenses'), ests = all('estimates');
      const D = { A: page.NBDJobCostAudit, MF: page.NBDMarginFloor, rows: page.NBDCustomerEstimateRows, settings: null, leads: [lead], estimates: ests, costs: { A: costs }, collected: { A: Math.round((RV.collectedByLead(invs, 0, 8.64e15).A || 0) * 100) }, owed: {}, lastPaid: {}, roleOf: () => 'won', nameOf: () => 'x' };
      const G = page.NBDJobProfitLogic, b = page.NBDJobStackLogic.build({ row: G.jobsOf(D)[0], lead, jobs: [{ id: 'j1' }], estimates: ests, invoices: invs, supplements: all('supplements'), costs, ledger: [...w.store].filter(([k]) => k.startsWith('stripeLedger/')).map(([, v]) => v), crewDays: [], rates: null, companyId: 'co-a', shadowed: page.NBDExternalInvoice.shadowedExternalIds(invs) },
        { A: D.A, MF: D.MF, R: D.rows, IP: page.InvoicePipeline, JS: page.NBDJobStatement, RV, GROUPS: G.GROUPS, pickEstimate: G.pickEstimate });
      return [b.money.collectedCents, b.money.totalCents, b.costs.totalCents, b.fees.takenCents, b.left.soFar.cents].join();
    };
    const part = { status: 'partial', balanceDue: 4000, payments: [{ amount: 6000, at: at(10), method: 'check' }] };
    const cases = {
      'a plain job': {}, 'part paid': { inv: part },
      'a refund and a payment taken back': { inv: { payments: [{ amount: 10000, at: at(10), method: 'check' }, { amount: 500, at: at(9), method: 'check' }, { amount: -500, at: at(9), method: 'check' }], refunds: [{ amount: 300, at: at(5) }] } },
      'a change order, a supplement and a money-back cost': { lead: { changeOrders: [{ label: 'Extra', cents: 50000, signed: true, at: NOW - DAY }] }, docs: { 'supplements/s1': { companyId: 'co-a', userId: 'rep1', leadId: 'A', parentEstimateId: 'e1', status: 'approved', supplementTotal: 800, approvedBy: 'own1', approvedAt: at(10), approvalEvidence: { note: 'On file' } }, 'expenses/x3': { companyId: 'co-a', userId: 'own1', leadId: 'A', category: 'materials', costType: 'direct', entryType: 'credit', amountCents: 12345, date: at(3) } } },
      'a card fee on record': { inv: { payments: [{ amount: 10000, at: at(10), method: 'stripe', stripeRef: 'ch_1' }] }, docs: { 'stripeLedger/l1': { id: 'ch_1', companyId: 'co-a', kind: 'charge', status: 'succeeded', amountCents: 1000000, feeCents: 29030, atMs: NOW - 10 * DAY, match: { leadId: 'A', invoiceId: 'i1' } } } },
    };
    for (const k of Object.keys(cases)) {
      const w = world(cases[k]), s = (await w.own({ action: 'job', leadId: 'A' })).sheet, mine = [s.collectedCents, s.totalCents, s.spentCents, s.feeCents, s.profitCents].join();
      ok(k + ': the same figures', mine === screen(w) && s.ready, mine + ' / ' + screen(w));
    }
  }

  {
    const who = { subId: 's1', name: 'Marco Sample', basis: 'job', payCents: 50000 };
    const w = world({ docs: { 'companies/co-a/subs/s1': { name: 'Marco Sample' }, 'companies/co-a/jobCrewPay/A__j1': { leadId: 'A', jobId: 'j1', planState: '', plan: [], didState: 'people', did: [who] } } });
    const s = (await w.own({ action: 'job', leadId: 'A' })).sheet;
    ok('pay still owed to the crew comes off the profit before anyone\'s share', s.ready && s.spentCents === 650000 && s.profitCents === 350000, JSON.stringify(s));
  }

  section('what a person earns');
  {
    const sheet = { collectedCents: 1000000, totalCents: 1000000, taxCents: 0, profitCents: 400000 }, S = (o) => Object.assign({}, sheet, o);
    ok('percent of profit, of the contract, and flat', L.earned(P('profit', 1000), sheet) === 40000 && L.earned(P('contract', 500), sheet) === 50000 && L.earned(P('flat', 25000), sheet) === 25000);
    ok('only money that came in counts', L.earned(P('contract', 500), S({ collectedCents: 600000 })) === 30000 && L.earned(P('profit', 1000), S({ collectedCents: 600000, profitCents: 0 })) === 0 && L.earned(P('flat', 25000), S({ collectedCents: 999999 })) === 0);
    ok('a job that lost money pays nothing, and takes nothing back', L.earned(P('profit', 1000), S({ profitCents: -250000 })) === 0);
    ok('nothing on money over the contract, or on sales tax', L.earned(P('contract', 1000), S({ collectedCents: 1200000 })) === 100000 && L.earned(P('contract', 1000), S({ taxCents: 70000 })) === 93000 && L.earned(P('profit', 1000), S({ taxCents: 70000 })) === 33000);
    const two = (a, b, share, s) => L.amounts([{ plan: a, shareBp: share }, { plan: b, shareBp: 10000 - share }], s);
    let exact = true;
    for (let c = 399900; c < 400100; c += 7) for (const sh of [5000, 3333, 1, 9999]) { const s = S({ profitCents: c }), t = two(P('profit', 1000), P('profit', 1000), sh, s); if (t[0] + t[1] !== L.earned(P('profit', 1000), s) || t.some((n) => n < 0 || !Number.isInteger(n))) exact = false; }
    ok('two people on one plan split it to the cent', exact);
    ok('two people on different plans each get their share of their own', two(P('profit', 1000), P('flat', 20000), 6000, sheet).join() === '24000,8000');
    ok('a plan is checked', [P('profit', 0), P('profit', 5001), P('contract', 1.5), P('flat', 0), { basis: 'x', bp: 100 }].every((p) => { try { L.cleanPlan(p); return false; } catch (e) { return true; } }));
  }

  section('nothing before the owner approves the sheet');
  {
    const w = world();
    await w.own({ action: 'plan', uid: 'rep1', plan: P('profit', 1000) });
    ok('a plan alone makes no line', !(await w.rep({ action: 'mine' })).lines.length);
    ok('an old look at the sheet can\'t be approved', /figures changed while this was open/.test(await no(w.own({ action: 'approve', leadId: 'A', sig: 'old', people: [{ uid: 'rep1', shareBp: 10000 }] }))));
    const r = await approve(w);
    ok('approved, the line is there for the month', lines(w).length === 1 && lines(w)[0].amountCents === 40000 && lines(w)[0].month === '2026-12' && r.approved.changed === false);
    ok('a person with no plan, a stranger, a viewer, and shares that don\'t add up are refused', /no commission plan/.test(await no(approve(w, [{ uid: 'rep2', shareBp: 10000 }]))) && /on your team/.test(await no(approve(w, [{ uid: 'zed', shareBp: 10000 }]))) && /on your team/.test(await no(approve(w, [{ uid: 'view1', shareBp: 10000 }]))) && /add up to 100%/.test(await no(approve(w, [{ uid: 'rep1', shareBp: 9000 }]))));
    const bad = { 'not finished': [{ lead: { stage: 'install_in_progress', stageRole: 'job' } }, /isn't finished/], 'a cost missing': [{ docs: { 'expenses/x2': { deleted: true, companyId: 'co-a', leadId: 'A' } } }, /Costs are missing/], 'no approved total': [{ est: { signatureStatus: '', status: 'draft' }, inv: { deleted: true } }, /no approved total|No money/] };
    for (const k of Object.keys(bad)) { const x = world(bad[k][0]); await x.own({ action: 'plan', uid: 'rep1', plan: P('profit', 1000) }); ok(k + ': refused', bad[k][1].test(await no(approve(x)))); }
  }

  section('later changes');
  {
    const w = world({ inv: { status: 'partial', balanceDue: 2000, payments: [{ amount: 8000, at: at(10), method: 'check' }] } });
    await w.own({ action: 'plan', uid: 'rep1', plan: P('profit', 1000) });
    await approve(w);
    await w.own({ action: 'paid', leadId: 'A', lineId: 'c1', paid: true });
    const paid = JSON.stringify(lines(w)[0]);
    ok('paid is a note on the line', lines(w)[0].paid === true && lines(w)[0].amountCents === 20000 && lines(w)[0].paidBy === 'own1');
    w.store.set('expenses/late', { companyId: 'co-a', userId: 'own1', leadId: 'A', category: 'materials', costType: 'direct', amountCents: 50000, date: at(1) });
    const j = await w.own({ action: 'job', leadId: 'A' });
    ok('a late cost flags the job and changes no line', j.approved.changed === true && JSON.stringify(lines(w)[0]) === paid && j.approved.people[0].overCents === 5000);
    ok('so does the month\'s statement', (await w.own({ action: 'statement' })).jobs[0].changed === true && /Changed since approved/.test(UI.statementHtml(await w.own({ action: 'statement' }), false)));
    await approve(w);
    ok('approved again for less: the paid line stays, nothing is taken back', lines(w).length === 1 && JSON.stringify(lines(w)[0]) === paid);
    Object.assign(w.store.get('invoices/i1'), { status: 'paid', balanceDue: 0, payments: [{ amount: 8000, at: at(10), method: 'check' }, { amount: 2000, at: at(0.1), method: 'check' }] });
    await w.own({ action: 'plan', uid: 'rep1', plan: P('profit', 5000) });
    w.store.now = NOW + 5 * DAY;
    await approve(w);
    ok('the rest of the money comes in: only the difference is added, at the plan it was approved with, in the new month', JSON.stringify(lines(w)[0]) === paid && lines(w).length === 2 && lines(w)[1].amountCents === 15000 && lines(w)[1].month === '2027-01' && lines(w)[1].bp === 1000);
    await approve(w);
    ok('approving twice adds nothing twice', lines(w).length === 2 && lines(w)[1].amountCents === 15000);
    await w.own({ action: 'paid', leadId: 'A', lineId: lines(w)[1].id, paid: true }); await approve(w);
    ok('fully paid, there is nothing more to add', lines(w).length === 2 && lines(w).reduce((s, l) => s + l.amountCents, 0) === 35000);
    w.store.down = 'expenses';
    ok('a job that can\'t be read says so, and never "unchanged"', (await w.own({ action: 'statement', month: '2027-01' })).jobs[0].unread === true);
  }

  section('what a rep can see');
  {
    const w = world();
    await w.own({ action: 'plan', uid: 'rep1', plan: P('profit', 1000) }); await w.own({ action: 'plan', uid: 'rep2', plan: P('contract', 500) });
    await approve(w, [{ uid: 'rep1', shareBp: 6000 }, { uid: 'rep2', shareBp: 4000 }]);
    const a = await w.rep({ action: 'mine' }), b = await w.rep2({ action: 'mine' }), noDay = (v) => JSON.stringify(v, (k, x) => (/atMs$/i.test(k) ? 0 : x)), all = noDay(a) + noDay(b);
    ok('their own amount and nobody else\'s', a.lines.length === 1 && a.lines[0].amountCents === 24000 && b.lines[0].amountCents === 20000 && !/Bo Sample|rep2|20000/.test(JSON.stringify(a)) && !/Ari Sample|rep1|24000/.test(JSON.stringify(b)));
    ok('a percent of profit has no rate and no share on it', a.lines[0].rate === '' && a.lines[0].share === '' && !/1000|6000|%/.test(noDay(a)));
    ok('a percent of the contract shows its rate', b.lines[0].rate === '5%' && b.lines[0].share === '40%');
    ok('no cost, margin, profit figure, total or flag is sent', !/sheet|sig|cost|margin|profitCents|changed|spent|collected|400000|600000|1000000/i.test(all) && Object.keys(a.lines[0]).sort().join() === 'amountCents,atMs,basis,job,paid,paidAtMs,rate,share');
    ok('every other action is refused', (await Promise.all(['people', 'plan', 'job', 'approve', 'paid', 'statement'].map((action) => no(w.rep({ action, leadId: 'A', uid: 'rep1', plan: P('flat', 100), lineId: 'c1', paid: true }))))).every((m) => /Only the company owner/.test(m)));
    const lost = world({ docs: { 'expenses/big': { companyId: 'co-a', userId: 'own1', leadId: 'A', category: 'materials', costType: 'direct', amountCents: 900000, date: at(1) } } });
    await lost.own({ action: 'plan', uid: 'rep1', plan: P('profit', 1000) }); await approve(lost);
    ok('a job that lost money is a $0.00 line for the owner, and is not shown to the rep', lines(lost)[0].amountCents === 0 && !(await lost.rep({ action: 'mine' })).lines.length && /nothing to pay/.test(await no(lost.own({ action: 'paid', leadId: 'A', lineId: 'c1', paid: true }))));
    // The screen itself, for a rep, on a stand-in page: one call, for their own lines, and nothing an owner sees.
    const els = { 'stab-panel-profile': { appendChild(x) { els[x.id] = x; } } }, asked = [], on = {}, el = () => ({ dataset: {}, classList: { add() {} }, addEventListener(t, f) { on[t] = f; }, remove() {}, querySelector: () => ({ addEventListener(t, f) { on.open = f; } }), set innerHTML(h) { this.h = h; if (/id="cmBody"/.test(h)) els.cmBody = el(); }, get innerHTML() { return this.h; } });
    const page = { _user: { uid: 'rep1' }, _userClaims: { role: 'sales_rep', companyId: 'co-a' }, NBDFlags: { enabled: (n) => n === 'jobCommissions' && page.on }, on: false, addEventListener(t, f) { on[t] = f; }, __importFunctions: async () => ({ getFunctions: () => ({}), httpsCallable: () => async (d) => { asked.push(d.action); return { data: await w.rep(d) }; } }),
      document: { getElementById: (id) => els[id] || null, createElement: el, body: { appendChild(x) { els[x.id] = x; } } } };
    vm.runInNewContext(read('docs/pro/js/commissions.js'), { window: page });
    ok('flag off: no card', !els.cmCard);
    page.on = true; on['nbd:flags-loaded'](); on.open(); await new Promise((r) => setTimeout(r, 15));
    ok('a rep\'s screen asks once, for their own, and shows the amount', asked.join() === 'mine' && /Pat Customer/.test(els.cmBody.innerHTML) && /\$240.00/.test(els.cmBody.innerHTML) && !/data-cm=/.test(els.cmBody.innerHTML));
    ok('no client rule opens the records', !/commission_jobs|commission_plans/.test(read('firestore.rules')));
  }

  section('company, owner, and switched off');
  {
    const w = world();
    w.store.set('leads/B', { companyId: 'co-b', userId: 'z' });
    ok('another company\'s customer is not found, and its costs never come in', /not here any more/.test(await no(w.own({ action: 'job', leadId: 'B' }))) && (await w.own({ action: 'job', leadId: 'A' })).sheet.spentCents === 600000);
    w.store.set('canvassers/co-a__rep1', { companyId: 'co-a', uid: 'rep1', pct: 10, active: true });
    const people = (await w.own({ action: 'people' })).people;
    ok('the owner is on the list, a viewer is not, and a canvasser share is pointed out', people.map((p) => p.uid).join() === 'own1,rep1,rep2' && people[1].canvasser === true && people[2].canvasser === false);
    ok('app check, the ghost guard, the viewer check, the flag, then who the owner is', /enforceAppCheck: true[\s\S]*wrapCallable\([\s\S]*assertNotViewer\(request\.auth\.token\)[\s\S]*flagForUid\(db, uid, \{ flag: FLAG_NAME \}\)[\s\S]*ownerUidFor\(companyId\)\) === uid/.test(read('functions/job-commissions.js')));
    ok('nothing loads with the flag off', /jobCommissions: 'commissions'/.test(read('docs/pro/js/dark-features.js')));
    ok('names are escaped', !/<i>/.test(UI.mineHtml({ months: ['2026-12'], month: '2026-12', totalCents: 1, unpaidCents: 1, lines: [{ job: '<i>x</i>', basis: '<i>', amountCents: 1 }] })));
  }
  done();
})().catch((e) => { console.error(e); process.exit(1); });

/**
 * tests/job-crew-pay-ui-2026-12-31.test.js
 *
 * "Crew and pay" on the customer page (docs/pro/js/job-crew-pay.js, flag jobCrewPay), driven like a person: the real
 * panel, its rules and sub-payments-logic.js in a vm sandbox with a tiny stand-in for the page and for Firestore that
 * refuses a stale save the way firestore.rules does. A click only counts when that button is on the screen and enabled.
 * Made-up people and amounts. Zero deps. Run: node tests/job-crew-pay-ui-2026-12-31.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const JS = path.join(__dirname, '..', 'docs', 'pro', 'js');
let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); } else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? ' : ' + JSON.stringify(detail) : '')); }
}
const settle = async () => { for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r)); };
const ymd = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };

function open(o) {
  const st = Object.assign({ flag: true, claims: {}, uid: 'co-a', end: ymd(-2), start: ymd(-3), confirm: true, stage: 'crew_scheduled',
    roster: [{ id: 'marco', name: 'Marco' }, { id: 'dee', name: 'Dee' }, { id: 'blue', name: 'Blue Door Siding', insuranceExpiry: ymd(-30) }] }, o);
  const store = st.store || { 'catalogCosts/co-a': { crewDayRates: { one: 200, oneShort: 120 } } };
  const byId = {}, on = {}, winOn = {}, calls = { events: [], toasts: [], uploads: [], asked: [] };
  let n = 0;
  const el = () => { const e = { id: '', className: '', innerHTML: '', hidden: false, scrollTop: 0, classList: { add() {}, remove() {} }, focus() {}, contains: () => false, hasAttribute: () => false,
    querySelector: () => null, querySelectorAll: () => [], remove() { delete byId[e.id]; }, appendChild(c) { byId[c.id] = c; }, insertBefore(c) { byId[c.id] = c; } }; return e; };
  const host = el(); host.parentNode = el(); host.nextSibling = null; byId.productionPanel = host;
  const val = (v) => (v === 'NOW' ? 1 : v);
  const put = (p, d) => { store[p] = Object.fromEntries(Object.entries(d).map(([k, v]) => [k, val(v)])); };
  const refuse = () => { throw Object.assign(new Error('no'), { code: 'permission-denied' }); };
  const w = {
    console: { log() {}, warn() {} }, setTimeout: (f, ms) => setTimeout(f, ms), clearTimeout, Promise, Date, Math, JSON, Object, Array, String, Number, RegExp, Error, parseInt, parseFloat, isFinite, isNaN,
    document: { body: el(), activeElement: null, getElementById: (id) => byId[id] || null, createElement: el, querySelector: () => null, addEventListener: (t, f) => { (on[t] = on[t] || []).push(f); } },
    navigator: st.navigator || { onLine: true }, location: { hash: st.hash || '', search: st.search || '' }, CustomEvent: function (t, d) { this.type = t; this.detail = d.detail; }, dispatchEvent(e) { calls.events.push(e.type); }, addEventListener: (t, f) => { winOn[t] = f; },
    _userClaims: st.claims, auth: { currentUser: { uid: st.uid } }, NBDFlags: { enabled: (f) => f === 'jobCrewPay' && st.flag }, db: 'db', _focusJobId: st.focus || null, _leads: [],
    NBDProduction: { _state: { leadId: 'birch', lead: { id: 'birch', firstName: 'Pat', lastName: 'Sample', stage: st.stage, activeJobId: 'j1', jobValue: 2000 } }, subs: () => st.roster.slice(), loadSubs: async () => {}, saveSub: async (s) => { st.roster.push({ id: 'new1', name: s.name }); } },
    NBDProductionLogic: { COMMITTED: ['crew_scheduled'], jobRange: () => (st.end ? { start: st.start, end: st.end } : null) },
    NBDProofPhotos: { check: () => ({ ok: true }), choose: (cb) => cb([{ name: 'check.jpg' }]), hydrate() {}, thumbsHtml: (p) => p.map((x) => '<i>' + x + '</i>').join(''),
      upload: async (files, at) => { if (st.uploadFails) throw new Error('x'); return files.map((f, i) => { const p = at(i, 'check', 'jpg'); calls.uploads.push(p); return { path: p }; }); } },
    ScriptLoader: { load: async () => {} }, showToast: (m) => calls.toasts.push(m), nbdConfirm: async (m) => { calls.asked.push(m); return st.confirm; },
    collection: (db, ...p) => p.join('/'), doc: (a, ...p) => (p.length ? (a === 'db' ? p.join('/') : a + '/' + p.join('/')) : a + '/auto' + (++n)), query: (c, ...f) => ({ c, f }), where: (k, op, v) => [k, v], serverTimestamp: () => 'NOW',
    getDocs: async (q) => { const c = q.c || q, f = q.f || []; if (st.denied && /jobCrewPay/.test(c)) refuse(); const rows = Object.keys(store).filter((p) => p.startsWith(c + '/') && p.slice(c.length + 1).indexOf('/') === -1).filter((p) => f.every(([k, v]) => store[p][k] === v)); return { metadata: { fromCache: !!st.cached }, forEach: (g) => rows.forEach((p) => g({ id: p.split('/').pop(), data: () => store[p] })) }; },
    getDoc: async (p) => ({ exists: () => !!store[p], data: () => store[p] }),
    updateDoc: async (p, d) => { put(p, Object.assign({}, store[p], d)); },
    writeBatch: () => { const todo = []; return { set: (p, d) => todo.push([p, d]), update: (p, d) => todo.push([p, Object.assign({}, store[p], d)]),
      commit: async () => { todo.forEach(([p, d]) => { if (/jobCrewPay/.test(p) && d.rev !== ((store[p] || {}).rev || 0) + 1) refuse(); }); todo.forEach(([p, d]) => put(p, d)); } }; },
  };
  w.window = w;
  vm.createContext(w);
  ['sub-payments-logic.js', 'job-crew-pay-logic.js', 'job-crew-pay.js'].filter((f) => f !== st.missing).forEach((f) => vm.runInContext(fs.readFileSync(path.join(JS, f), 'utf8'), w, { filename: f }));
  const html = () => (byId.jobCrewPay && !byId.jobCrewPay.hidden ? byId.jobCrewPay.innerHTML : '') + (byId.jcpOverlay ? byId.jcpOverlay.innerHTML : '');
  const attrs = (tag) => { const a = {}; tag.replace(/([\w-]+)="([^"]*)"/g, (m, k, v) => { a[k] = v.replace(/&#39;/g, '\'').replace(/&amp;/g, '&'); }); return a; };
  const tap = async (want) => {
    const tag = (html().match(/<button[^>]*>/g) || []).find((b) => { const a = attrs(b); return Object.keys(want).every((k) => String(a[k]) === String(want[k])); });
    if (!tag) throw new Error('not on the screen: ' + JSON.stringify(want));
    if (/ disabled/.test(tag)) throw new Error('disabled: ' + JSON.stringify(want));
    const a = attrs(tag), t = { getAttribute: (k) => (k in a ? a[k] : null), closest: () => t, disabled: false };
    on.click.forEach((f) => f({ target: t })); await settle();
  };
  const type = async (k, i, v) => {
    const tag = (html().match(/<(input|select)[^>]*>/g) || []).find((x) => attrs(x)['data-jcp-in'] === k && attrs(x)['data-i'] === String(i));
    if (!tag) throw new Error('no box: ' + k);
    const a = attrs(tag), t = { value: v, id: a.id, getAttribute: (x) => (x in a ? a[x] : null) };
    ['input', 'change'].forEach((e) => on[e].forEach((f) => f({ type: e, target: t }))); await settle();
  };
  const A = (a, o2) => Object.assign({ 'data-jcp': a }, o2), set = (k, i, v) => tap(A('set', { 'data-k': k, 'data-i': i, 'data-v': v }));
  const api = { w, on, winOn, store, calls, st, byId, html, tap: (a, o2) => tap(A(a, o2)), set, type, text: () => html().replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '), rec: (id) => store['companies/co-a/jobCrewPay/' + (id || 'birch__j1')], costs: () => Object.keys(store).filter((p) => p.startsWith('expenses/')).map((p) => store[p]) };
  w.NBDJobCrewPay.render();
  return settle().then(() => api);
}
const cost = (o) => Object.assign({ userId: 'co-a', companyId: 'co-a', category: 'subcontractor', costType: 'direct', supplier: 'Marco', subId: 'marco', amountCents: 20000, taxCents: 0, paymentMethod: 'cash', date: new Date(), leadId: null }, o);

(async () => {
  console.log('A. who sees it');
  ok('switched off: nothing', (await open({ flag: false })).html() === '');
  for (const [who, uid, claims] of [['a manager', 'mike', { role: 'manager', companyId: 'co-a' }], ['a sales rep', 'al', { role: 'sales_rep', companyId: 'co-a' }], ['a viewer', 'co-a', { role: 'viewer' }], ['a crew login', 'co-a', { role: 'crew' }]]) ok(who + ': nothing', (await open({ uid, claims })).html() === '');
  ok('an admin the rules refuse: nothing', (await open({ uid: 'x', claims: { role: 'company_admin', companyId: 'co-a' }, denied: true })).html() === '');
  ok('a new lead that isn’t work yet: nothing', (await open({ stage: 'new', end: '' })).html() === '');
  ok('a new lead you already paid someone on: there it is', /Paid to crew so far/.test((await open({ stage: 'new', end: '', store: { 'expenses/a': cost({ leadId: 'birch' }) } })).text()));

  console.log('B. before the job');
  let p = await open({ start: ymd(1), end: ymd(2) });
  ok('it asks who is going', /Who’s going\?/.test(p.html()));
  await p.tap('plan'); await p.tap('who', { 'data-id': 'marco' });
  ok('a full day at the company’s own private rate', /value="200"/.test(p.html()) && /Planned labor \$200, 10% of the \$2,000 price/.test(p.text()));
  let blocked = ''; try { await p.tap('who', { 'data-id': 'blue' }); } catch (e) { blocked = e.message; }
  ok('ended insurance: can’t be picked', /disabled/.test(blocked));
  await p.tap('step', { 'data-k': 'full', 'data-i': 0, 'data-v': 1 }); await p.tap('step', { 'data-k': 'half', 'data-i': 0, 'data-v': 1 });
  await p.type('halfRate', 0, '120'); await p.type('label', 0, 'crew');
  await p.tap('save');
  ok('the plan is saved, and no payment is made', p.rec().plan[0].payCents === 52000 && p.rec().planState === 'people' && p.costs().length === 0 && /Planned: 2 full days and 1 half day/.test(p.text()), p.rec());
  ok('it remembers how Marco is paid and your label', p.store['companies/co-a/crewPeople/marco'].fullCents === 20000 && p.store['companies/co-a/crewPeople/marco'].label === 'crew');
  ok('and stops asking', !/jcp-ask/.test(p.html()));

  console.log('C. after the job, as planned');
  p = await open({ store: p.store, hash: '#crew-pay-did', search: '?id=birch&job=j1' });
  ok('coming from Home, the question is already open', /Went as planned, and everyone’s paid\?/.test(p.text()));
  ok('a link to another of their jobs opens nothing until that job is on the page', !/Went as planned/.test((await open({ store: p.store, hash: '#crew-pay-did', search: '?id=birch&job=j2' })).text()));
  const second = await open({ store: {}, focus: 'j2', hash: '#crew-pay-did', search: '?id=birch&job=j2' });
  ok('and then opens on that job, though it isn’t the current one', /Who went, and what did you pay\?/.test(second.text()) && !!second.byId.jcpOverlay);
  p = await open({ store: p.store });
  ok('it asks who went, and shows no profit yet', /Who went, and what did you pay\?/.test(p.text()) && /Labor is missing/.test(p.text()) && !/Left after/.test(p.text()));
  await p.tap('did'); await p.set('as-planned', 0, 'zelle');
  ok('one tap fills in what he is owed', /value="520"/.test(p.html()));
  await p.tap('file', { 'data-i': 0 }); await p.type('payNote', 0, 'Paid in the driveway'); await p.tap('save');
  let c = p.costs()[0];
  ok('the other screens are told to read again', p.calls.events.indexOf('nbd:crew-pay-saved') !== -1);
  ok('one cost row, on this job, with the photo and the note', p.costs().length === 1 && c.amountCents === 52000 && c.paymentMethod === 'zelle' && c.leadId === 'birch' && c.jobId === 'j1' && c.subId === 'marco' && c.note === 'Paid in the driveway' && /^receipts\/co-a\/sub-proofs\//.test(c.proofPaths[0]) && c.companyId === 'co-a' && c.userId === 'co-a' && c.source === 'job_crew_pay', c);
  ok('the job now shows its labor and what is left', /Labor \(26% of the price\) \$520/.test(p.text()) && /Left after those, before overhead \(74% of the price\) \$1,480/.test(p.text()) && !/you still owe/.test(p.text()), p.text());

  console.log('D. a change, and a payment crossed out');
  await p.tap('did'); await p.set('went', 0, '');
  await p.tap('save');
  ok('someone you paid can’t be "didn’t go"', /You’ve already paid Marco/.test(p.text()) && p.rec().did.length === 1);
  await p.set('went', 0, '1'); await p.tap('step', { 'data-k': 'full', 'data-i': 0, 'data-v': 1 }); await p.tap('save');
  ok('a longer job: the new pay is owed, the old value is kept', /you still owe \$200/.test(p.text()) && /Marco changed from 2 full days and 1 half day \(\$520\) to 3 full days/.test(p.rec().log[0].what) && p.costs().length === 1, p.rec().log);
  const pid = Object.keys(p.store).find((k) => k.startsWith('expenses/')).slice(9);
  await p.tap('void', { 'data-id': pid }); await p.tap('void-yes', { 'data-id': pid });
  ok('crossing out needs a reason', p.costs()[0].deleted !== true && /Say why/.test(p.text()));
  await p.tap('void', { 'data-id': pid });
  p.byId.jcpWhy = { value: 'Wrong person', id: 'jcpWhy', getAttribute: () => null, focus() {} }; await p.tap('void-yes', { 'data-id': pid }); delete p.byId.jcpWhy;
  ok('crossed out: kept with its reason, no longer counted', p.costs().length === 1 && p.costs()[0].deleted === true && p.costs()[0].editLog.some((x) => x.note === 'Wrong person') && /you still owe \$720/.test(p.text()), p.text());

  console.log('E. a payment you may already have');
  p = await open({ store: { 'expenses/old': cost({ editLog: [] }) } });
  await p.tap('did'); await p.tap('who', { 'data-id': 'marco' }); await p.type('fullRate', 0, '200'); await p.set('how', 0, 'cash'); await p.tap('save');
  ok('it asks before adding a second', /You may already have this one/.test(p.text()) && /with no job on it yet/.test(p.text()) && p.costs().length === 1 && !p.rec());
  await p.tap('dup-same', { 'data-i': 0 });
  ok('"same payment": that one goes on this job, none is added', p.costs().length === 1 && p.costs()[0].leadId === 'birch' && p.costs()[0].jobId === 'j1' && p.rec().didState === 'people' && !/you still owe/.test(p.text()), p.costs());
  await p.tap('pay'); await p.tap('who', { 'data-id': 'marco' }); await p.set('how', 0, 'cash'); await p.type('now', 0, '200'); await p.tap('save');
  ok('nothing owed and the same amount again: asked', /on this job/.test(p.text()) && p.costs().length === 1);
  await p.tap('dup-new', { 'data-i': 0 });
  ok('"another one": it is added', p.costs().length === 2);

  console.log('E2. one payment over two jobs');
  const oakToo = { 'leads/oak': { firstName: 'Oak', lastName: 'Sample' }, 'companies/co-a/jobCrewPay/oak__k1': { leadId: 'oak', jobId: 'k1', did: [{ subId: 'marco', name: 'Marco' }], didState: 'people', updatedAt: new Date() }, 'companies/co-a/jobCrewPay/elm': { leadId: 'elm', did: [{ subId: 'dee' }] } };
  p = await open({ store: Object.assign({}, oakToo) });
  const part = async (k, n, v) => { const t = { value: v, id: '', getAttribute: (x) => (x === 'data-jcp-split' ? k : x === 'data-n' ? String(n) : null) }; ['input', 'change'].forEach((e) => p.on[e].forEach((g) => g({ type: e, target: t }))); await settle(); };
  await p.tap('pay'); await p.tap('who', { 'data-id': 'marco' }); await p.set('how', 0, 'zelle'); await p.type('now', 0, '500'); await p.tap('file', { 'data-i': 0 }); await p.tap('split');
  ok('only jobs he is on are offered', /Oak Sample/.test(p.html()) && !/value="elm"/.test(p.html()));
  await p.tap('save');
  ok('the other job has to be picked', /Pick the other job/.test(p.text()) && p.costs().length === 0);
  await part('job', 0, 'oak__k1'); await part('amount', 0, '500'); await p.tap('save');
  ok('nothing left for this job: refused', /nothing is left for this one/.test(p.text()) && p.costs().length === 0);
  await part('amount', 0, '200'); await p.tap('save');
  const rows = p.costs().sort((a, b) => b.amountCents - a.amountCents);
  ok('two rows that add up, each on its own job, tied together, same photo', rows.length === 2 && rows[0].amountCents === 30000 && rows[0].leadId === 'birch' && rows[1].amountCents === 20000 && rows[1].leadId === 'oak' && rows[1].jobId === 'k1' && rows[0].splitId === rows[1].splitId && rows.every((x) => x.splitCents === 50000 && x.proofPaths.length === 1 && x.subId === 'marco'), rows);
  ok('the panel says it is part of a bigger one', /Part of one \$500 payment/.test(p.text()));
  await p.tap('pay'); await p.tap('who', { 'data-id': 'marco' }); await p.set('how', 0, 'zelle'); await p.type('now', 0, '500'); await p.tap('save');
  ok('the same $500 again is asked about', /You may already have this one/.test(p.text()) && p.costs().length === 2);
  await p.tap('dup-same', { 'data-i': 0 });
  const here = Object.keys(p.store).find((k) => k.startsWith('expenses/') && p.store[k].leadId === 'birch').slice(9);
  await p.tap('void', { 'data-id': here }); ok('crossing out warns that it covers more than one job', /off every job it covers/.test(p.text()));
  p.byId.jcpWhy = { value: 'Bounced', id: 'jcpWhy', getAttribute: () => null, focus() {} }; await p.tap('void-yes', { 'data-id': here }); delete p.byId.jcpWhy;
  ok('crossed out on both', p.costs().length === 2 && p.costs().every((x) => x.deleted === true));

  p = await open({ store: Object.assign({ 'expenses/there': cost({ leadId: 'oak', jobId: 'k1' }) }, oakToo) });
  const split = async (o) => { await p.tap('pay'); await p.tap('who', { 'data-id': 'marco' }); await p.set('how', 0, 'zelle'); await p.type('now', 0, o.now); await p.tap('split'); await part('job', 0, 'oak__k1'); await part('amount', 0, o.oak); await p.tap('save'); };
  await split({ now: '500', oak: '200' });
  ok('the other job already has that part: asked', /You may already have this one/.test(p.text()) && p.costs().length === 1);
  await p.tap('dup-same', { 'data-i': 0 });
  ok('and "same payment" says what to do instead of dropping this job’s part', /that part is already in/.test(p.text()) && !!p.byId.jcpOverlay);
  const earned = { 'companies/co-a/jobCrewPay/birch__j1': { leadId: 'birch', jobId: 'j1', rev: 1, didState: 'people', did: [{ subId: 'marco', name: 'Marco', basis: 'job', full: 0, half: 0, fullCents: 0, halfCents: 0, qty: 0, rateCents: 80000, adjKind: '', adjCents: 0, payCents: 80000, note: '' }], plan: [], log: [] } };
  p = await open({ store: Object.assign({}, earned, oakToo) }); await split({ now: '500', oak: '400' }); const n1 = p.costs().length; await split({ now: '500', oak: '400' });
  ok('the same split twice is asked about, though this job still owes him more', n1 === 2 && p.costs().length === 2 && /You may already have this one/.test(p.text()), p.costs().length);

  console.log('F. nothing half saved');
  p = await open({ uploadFails: true, store: {} });
  await p.tap('did'); await p.tap('who', { 'data-id': 'dee' }); await p.type('fullRate', 0, '200'); await p.set('how', 0, 'cash'); await p.tap('file', { 'data-i': 0 }); await p.tap('save');
  ok('a photo that won’t upload stops the whole save', /could not be uploaded/.test(p.text()) && !p.rec() && p.costs().length === 0);
  p.st.uploadFails = false;
  p.store['companies/co-a/jobCrewPay/birch__j1'] = { leadId: 'birch', jobId: 'j1', planState: 'none', plan: [], didState: '', did: [], log: [], rev: 1 };
  await p.tap('save');
  ok('changed on another phone first: refused, no payment left behind, and it says so', p.costs().length === 0 && p.rec().rev === 1 && /changed somewhere else first/.test(p.text()) && !p.byId.jcpOverlay, p.text());
  const off = { onLine: true }; p = await open({ navigator: off, store: {} });
  await p.tap('did'); await p.tap('who', { 'data-id': 'dee' }); await p.type('fullRate', 0, '200'); off.onLine = false; await p.tap('save');
  ok('no signal: nothing saved, the answer stays on the screen', /no signal right now/.test(p.text()) && !p.rec() && !!p.byId.jcpOverlay);
  await p.tap('close');
  ok('closing asks first', p.calls.asked.length === 1 && !p.byId.jcpOverlay);

  console.log('G. what changed somewhere else');
  const plan1 = { leadId: 'birch', jobId: 'j1', planState: '', plan: [], didState: 'people', did: [{ subId: 'marco', name: 'Marco', basis: 'day', full: 1, half: 0, fullCents: 20000, halfCents: 0, qty: 0, rateCents: 0, adjKind: '', adjCents: 0, note: '', payCents: 20000 }], log: [], rev: 1 };
  p = await open({ store: { 'companies/co-a/jobCrewPay/birch__j1': Object.assign({}, plan1) } });
  await p.tap('pay'); await p.tap('who', { 'data-id': 'marco' }); await p.set('how', 0, 'cash');
  p.store['expenses/other'] = cost({ leadId: 'birch', jobId: 'j1' });
  await p.tap('save');
  ok('the same pay was put in on another screen while this was open: asked, not added', p.costs().length === 1 && /You may already have this one/.test(p.text()), p.text());
  p = await open({ store: { 'companies/co-a/jobCrewPay/birch__j1': Object.assign({}, plan1) } });
  await p.tap('pay'); await p.tap('who', { 'data-id': 'marco' }); await p.set('how', 0, 'cash'); p.st.cached = true; await p.tap('save');
  ok('a weak signal can’t be looked through: nothing is saved', p.costs().length === 0 && /Nothing was saved/.test(p.text()));
  ok('and a job that can’t be read doesn’t show as empty', /didn’t load/.test((await open({ cached: true, store: {} })).text()));
  const two = { 'leads/birch/jobs/j1': { createdAt: 1 }, 'leads/birch/jobs/j2': { createdAt: 2 }, 'expenses/old': cost({ leadId: 'birch' }) };
  p = await open({ store: Object.assign({}, two) });
  await p.tap('did'); p.w._focusJobId = 'j2'; p.winOn['nbd:stage-outbox'](); await settle();
  ok('the header moves to their other job: the open sheet comes down, it says so, and that job is shown', !p.byId.jcpOverlay && /moved to another job/.test(p.text()) && !/Marco/.test(p.text()));
  await p.tap('did'); await p.tap('who', { 'data-id': 'dee' }); await p.type('fullRate', 0, '200'); await p.set('how', 0, 'cash'); await p.tap('save');
  ok('the answer and its payment go on that same job', p.rec('birch__j2').did.length === 1 && !p.rec() && p.costs().filter((x) => x.jobId === 'j2').length === 1);
  p = await open({ store: {} });
  await p.tap('did'); await p.tap('who', { 'data-id': 'marco' }); await p.type('fullRate', 0, '200'); await p.type('adjKind', 0, 'extra'); await p.type('adj', 0, '50'); await p.set('how', 0, 'cash');
  const was = /value="250"/.test(p.html()); await p.type('adjKind', 0, 'off');
  ok('extra work changed to a take-off: the amount paid follows', was && /value="150"/.test(p.html()) && !/value="250"/.test(p.html()));
  p = await open({ claims: { role: 'company_admin', companyId: 'co-a' }, store: { 'expenses/t': cost({ userId: 'mike' }) } });
  await p.tap('did'); await p.tap('who', { 'data-id': 'marco' }); await p.type('fullRate', 0, '200'); await p.set('how', 0, 'cash'); await p.tap('save'); await p.tap('dup-same', { 'data-i': 0 });
  ok('a teammate’s payment: the answer is saved, theirs is left alone, and it says what to do', p.rec().didState === 'people' && p.costs().length === 1 && !p.costs()[0].leadId && /teammate logged that payment/.test(p.calls.toasts.join()));
  p = await open({ missing: 'job-crew-pay-logic.js', store: {} });
  const said = /didn’t load/.test(p.text()); vm.runInContext(fs.readFileSync(path.join(JS, 'job-crew-pay-logic.js'), 'utf8'), p.w); await p.tap('retry');
  ok('"Try again" works when a file didn’t download', said && /Who went, and what did you pay/.test(p.text()));

  console.log('H. the short answers');
  p = await open({ store: {} });
  await p.tap('later');
  ok('later: nothing is blocked, and it is quiet today', p.rec().skips === 1 && p.rec().askOn === ymd(1) && !/jcp-ask/.test(p.html()) && /Say who went/.test(p.text()));
  await p.tap('did'); await p.tap('did-none');
  ok('just me, no crew: no labor, and what is left shows', p.rec().didState === 'none' && /Just you on this one/.test(p.text()) && /Left after/.test(p.text()));
  p = await open({ store: {} });
  await p.tap('did'); await p.tap('new'); await p.type('newName', -1, 'Lou'); await p.tap('new-save');
  ok('someone new is added and on the job', p.st.roster.some((r) => r.name === 'Lou') && /<legend>Lou<\/legend>/.test(p.html()));
  p = await open({ store: { 'expenses/a': cost({ leadId: 'birch', jobId: 'j1' }) } });
  await p.tap('did-none');
  ok('"just me" is refused when pay is already on the job', !p.rec() && /already pay on this job/.test(p.text()));

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });

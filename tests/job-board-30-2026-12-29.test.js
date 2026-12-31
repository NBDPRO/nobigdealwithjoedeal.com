/**
 * job-board-30-2026-12-29.test.js: which lane a job is in for the next 30 days, and the two job card badges
 * (ADD-08, flag jobBoardMonth). Runs the real rules; every customer is made up and "today" is Mon Mar 1, 2027.
 * Run: node tests/job-board-30-2026-12-29.test.js
 */
'use strict';
const { ok, section, done, read } = Object.assign({ read: require('./lib/src-kit').read }, require('./lib/src-kit').suite('Next 30 days board and job card badges'));
const J = require('../docs/pro/js/job-board-30.js');

const today = '2027-03-01';
const L = (id, stage, x) => Object.assign({ id, firstName: id, stage, activeJobId: 'j1' }, x);
const order = (leadId, x) => Object.assign({ leadId, jobId: 'j1', store: 'Sample Supply', status: 'ordered', orderedDate: '2027-02-26' }, x);
const inv = (leadId, x) => Object.assign({ leadId, jobId: 'j1', status: 'sent', depositAmount: 100, amountPaid: 0 }, x);
const place = (l, x) => { const p = J.placeOf(l, Object.assign({ today, orders: [], invoices: [], tasks: {} }, x)); return p && p.lane; };

section('Lanes');
ok('ordered, no day yet', place(L('a', 'job_created'), { orders: [order('a')] }) === 'ordered' && place(L('a', 'materials_ordered')) === 'ordered');
ok('a cancelled order is not an order', place(L('a', 'job_created'), { orders: [order('a', { status: 'cancelled' })] }) === null);
ok('a start day or a planned week is Scheduled, even with materials ordered', place(L('a', 'materials_ordered', { scheduledDate: '2027-03-10' })) === 'scheduled' && place(L('a', 'contract_signed', { scheduledWeek: '2027-03-08' })) === 'scheduled');
ok('the start day has come: In progress without anyone moving the stage', place(L('a', 'contract_signed', { scheduledDate: today })) === 'progress');
ok('past its last day stays in view as In progress, marked late', J.placeOf(L('a', 'crew_scheduled', { scheduledDate: '2027-02-25' }), { today, orders: [], invoices: [], tasks: {} }).late === true);
ok('finished with an open to-do is Punch list', place(L('a', 'install_complete'), { tasks: { a: [{ title: 'Touch up paint' }] } }) === 'punch');
ok('a done to-do or a calendar event is not', place(L('a', 'install_complete'), { tasks: { a: [{ title: 'x', done: true }, { type: 'event' }] } }) === 'final');
ok('finished and clear is Ready for final invoice, until it is all paid', place(L('a', 'final_photos')) === 'final' && place(L('a', 'final_photos'), { invoices: [inv('a', { status: 'paid' })] }) === null);
ok('leads, lost, deleted, invoiced and closed jobs are not on it', [L('a', 'new'), L('a', 'lost'), L('a', 'crew_scheduled', { deleted: true, scheduledDate: today }), L('a', 'crew_scheduled', { _stageRole: 'lost', scheduledDate: today }), L('a', 'invoiced'), L('a', 'closed')].every((l) => place(l) === null));

section('The board');
const b = J.build([
  L('Later', 'crew_scheduled', { scheduledDate: '2027-04-20' }), L('Edge', 'crew_scheduled', { scheduledDate: '2027-03-31' }),
  L('Near', 'crew_scheduled', { scheduledDate: '2027-03-03' }), L('Far', 'crew_scheduled', { scheduledDate: '2027-03-17' }), L('Week', 'contract_signed', { scheduledWeek: '2027-03-15' }),
  L('Bare', 'contract_signed'), L('Punch', 'install_complete')
], { today, orders: [], invoices: [], tasks: { Punch: [{ title: 'Paint chip' }, { title: 'Gutter' }] } });
const sched = b.lanes[1];
ok('five lanes in order', b.lanes.map((x) => x.title).join('|') === 'Ordered|Scheduled|In progress|Punch list|Ready for final invoice');
ok('this week by day, later by week, soonest first; day 30 is in', sched.groups.map((g) => g.title + ':' + g.rows.map((r) => r.id)).join('|') === 'Wed, Mar 3:Near|Week of Mon, Mar 15:Week,Far|Week of Mon, Mar 29:Edge', sched.groups.map((g) => g.title + ':' + g.rows.map((r) => r.id)).join('|'));
ok('past 30 days and unplanned jobs are counted, not dropped', b.later === 1 && b.unplanned === 1);
ok('the punch card says what is open', b.lanes[3].groups[0].rows[0].note === 'Paint chip + 1 more');

section('Badges');
const bd = (l, d) => J.badges(l, Object.assign({ orders: [], invoices: [] }, d)).map((x) => x.text).join('|');
const job = L('a', 'crew_scheduled');
ok('deposit in / not in, from this job\'s own invoice', bd(job, { invoices: [inv('a', { depositPaid: true })] }) === 'Deposit received' && bd(job, { invoices: [inv('a', { amountPaid: 100 })] }) === 'Deposit received' && bd(job, { invoices: [inv('a', { amountPaid: 40 })] }) === 'Deposit not in yet');
ok('no deposit asked for, a draft, or another job\'s invoice: nothing is claimed', bd(job, { invoices: [inv('a', { depositAmount: 0 }), inv('a', { status: 'void' }), inv('a', { jobId: 'j2' }), inv('b')] }) === '');
ok('invoices or orders that did not load never read as "not in yet"', bd(job, { invoices: null, orders: null }) === '');
ok('the delivery date, then Materials here', bd(job, { orders: [order('a', { deliveryDate: '2027-03-05' })] }) === 'Delivery Fri, Mar 5' && bd(job, { orders: [order('a', { deliveryDate: '2027-02-27', status: 'delivered' })] }) === 'Materials here');
ok('a lead that has not signed has none', bd(L('a', 'estimate_submitted'), { orders: [order('a', { deliveryDate: '2027-03-05' })] }) === '');
ok('no amounts anywhere in the file\'s output', !/\$\d/.test(JSON.stringify(b)) && !/toFixed|toLocaleString/.test(read('docs/pro/js/job-board-30.js')));

section('On the page');
(async () => {
  const kit = require('./lib/src-kit'), vm = require('vm');
  const D = kit.makeDom(), doc = D.document || D, wrap = doc.createElement('div'), panel = doc.createElement('div');
  panel.id = 'schedPlanPanel'; (doc.body || doc.documentElement).appendChild(wrap); wrap.appendChild(panel);
  panel.insertAdjacentElement = (w, el) => wrap.appendChild(el);
  const find = (id) => wrap.children.find((c) => c.id === id) || null, listeners = {};
  let on = false, repaints = 0, cached = null;
  const d = new Date(), ymd = (n) => { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate() + n); return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0'); };
  const w = {
    document: { getElementById: find, createElement: (t) => doc.createElement(t) }, location: { hash: '#/schedule' }, setTimeout: () => 0,
    addEventListener: (t, f) => { (listeners[t] = listeners[t] || []).push(f); }, NBDFlags: { enabled: () => on },
    NBDProductionLogic: require('../docs/pro/js/production-logic.js'), NBDScheduleWindow: require('../docs/pro/js/schedule-window.js'),
    NBDProduction: { loadTenantOrders: async () => [order('a', { deliveryDate: ymd(2) })], tenantOrdersFailed: () => false },
    NBDRevenue: { cached: () => cached, loadInvoices: async () => { cached = [inv('a', { depositPaid: true })]; return cached; } },
    _leads: [L('a', 'contract_signed', { firstName: '<b>Pat' })], _taskCache: {},
  };
  w.renderLeads = () => { repaints++; w.NBDJobBoard30.badgesHtml(w._leads[0]); };
  const fire = (t, detail) => (listeners[t] || []).forEach((f) => f({ detail })), tick = () => new Promise((r) => setTimeout(r, 5));
  vm.runInNewContext(read('docs/pro/js/job-board-30.js'), { window: w, Promise, Date });
  ok('switch off: no panel, no badges, nothing read', !find('jobBoardMonth') && w.NBDJobBoard30.badgesHtml(w._leads[0]) === '' && !w.NBDJobBoard30._s.asked);
  on = true; fire('nbd:flags-loaded'); await tick();
  const html = find('jobBoardMonth').innerHTML;
  ok('switched on: the board shows, the name is escaped, a card opens the customer', /&lt;b>Pat|&lt;b&gt;Pat/.test(html) && !/<b>Pat/.test(html.replace('<b>&lt;', '')) && /data-sc-action="openCardDetail" data-sc-id="a"/.test(html), html.slice(0, 400));
  ok('the pipeline is painted once with both badges, not in a loop', repaints === 1 && /Deposit received/.test(w.NBDJobBoard30.badgesHtml(w._leads[0])) && /Delivery /.test(w.NBDJobBoard30.badgesHtml(w._leads[0])), repaints);
  cached = null; fire('nbd:data-refreshed', { source: 'leads' });
  ok('while the lead book reloads the badges stay', /Deposit received/.test(w.NBDJobBoard30.badgesHtml(w._leads[0])));
  await tick(); ok('...and nothing is painted again for the same facts', repaints === 1, repaints);

section('Switch');
ok('the card asks for badges only when the file is there', /window\.NBDJobBoard30 \? window\.NBDJobBoard30\.badgesHtml\(l\) : ''/.test(read('docs/pro/js/crm-pipeline.js')));
done();
})();

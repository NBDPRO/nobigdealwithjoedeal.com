'use strict';
/**
 * monday-money-world.js — one made-up company for the Monday money email
 * (tests/monday-money-2026-12-27.test.js, and the sample picture of the email).
 * Every name and number here is invented.
 *
 * The run is Mon 2026-12-28 07:45 Eastern, so last week is Mon 2026-12-21 to
 * Sun 2026-12-27.
 */
const at = (d, h) => Date.UTC(2026, 11, d, h == null ? 17 : h);          // December 2026, noon Eastern by default
const NOW = Date.UTC(2026, 11, 28, 12, 45);
const OWNER = 'owner1';
const TZ = 'America/New_York';

const lead = (id, firstName, lastName, o) => Object.assign({ id, firstName, lastName, companyId: OWNER, userId: OWNER, stage: 'new', createdAt: at(1) }, o);
const LEADS = [
  // last week's leads
  lead('t1', 'Alma', 'Sample', { source: 'Thumbtack', confirmedSource: 'thumbtack_paid', leadCost: 40, createdAt: at(21) }),
  lead('t2', 'Bruno', 'Sample', { source: 'Thumbtack', confirmedSource: 'thumbtack_paid', leadCost: 35.5, createdAt: at(23) }),
  lead('t3', 'Cleo', 'Sample', { source: 'Thumbtack', confirmedSource: 'thumbtack_paid', createdAt: at(27, 28) }),   // Sun 11 PM Eastern, no price on it
  lead('y1', 'Dev', 'Sample', { source: 'Yelp', confirmedSource: 'yelp', createdAt: at(22) }),
  lead('n1', 'Edie', 'Sample', { source: 'Website', createdAt: at(24) }),                                             // source not confirmed
  // not last week's: Monday 12:30 AM Eastern, deleted, imported
  lead('x1', 'Finn', 'Sample', { source: 'Thumbtack', confirmedSource: 'thumbtack_paid', leadCost: 90, createdAt: Date.UTC(2026, 11, 28, 5, 30) }),
  lead('x2', 'Gus', 'Sample', { source: 'Yelp', confirmedSource: 'yelp', createdAt: at(22), deleted: true }),
  lead('x3', 'Hope', 'Sample', { source: 'Yelp', confirmedSource: 'yelp', createdAt: at(22), importedAt: at(22) }),
  // won last week
  lead('w1', 'Ida', 'Example', { confirmedSource: 'yelp', stage: 'contract_signed', jobValue: 8000, closedAt: at(22) }),
  lead('w2', 'Jon', 'Example', { confirmedSource: 'referral', stage: 'job_created', jobValue: '$12,500.00', closedAt: at(26) }),
  // won the week before
  lead('w3', 'Kay', 'Example', { confirmedSource: 'yelp', stage: 'contract_signed', jobValue: 5000, closedAt: at(18) }),
  // finished last week: every cost in / no costs / materials only
  lead('f1', 'Leo', 'Finished', { confirmedSource: 'thumbtack_paid', stage: 'install_complete', jobValue: 10000, closedAt: at(2), completedAt: at(23) }),
  lead('f2', 'Mia', 'Finished', { confirmedSource: 'referral', stage: 'install_complete', jobValue: 4000, closedAt: at(3), completedAt: at(24) }),
  // finished long ago, edited last week: still not one of last week's
  lead('f3', 'Ned', 'Finished', { confirmedSource: 'referral', stage: 'closed', jobValue: 3000, closedAt: at(1), completedAt: at(4), updatedAt: at(25) }),
  // a Kentucky insurance job on hold
  lead('k1', 'Ona', 'Hold', { confirmedSource: 'referral', stage: 'contract_signed', closedAt: at(5), jobType: 'insurance', state: 'KY', address: '1 Example St, Covington, KY 41011', insuranceCarrier: 'Example Mutual' }),
];
// Pat is a repeat customer: the card is an old finished job, the new job was won last week.
LEADS.push(lead('r1', 'Pat', 'Repeat', { confirmedSource: 'google', stage: 'closed', jobValue: 2000, closedAt: Date.UTC(2026, 4, 5), completedAt: Date.UTC(2026, 4, 20), activeJobId: 'j1' }));
const JOBS = { r1: [
  { id: 'j1', companyId: OWNER, userId: OWNER, stage: 'closed', jobValue: 2000, closedAt: Date.UTC(2026, 4, 5) },
  { id: 'j2', companyId: OWNER, userId: OWNER, stage: 'contract_signed', jobValue: 6000, closedAt: at(23), createdAt: at(20) },
] };

const inv = (id, leadId, total, balanceDue, o) => Object.assign({ id, leadId, companyId: OWNER, createdBy: OWNER, total, balanceDue, status: balanceDue ? 'sent' : 'paid', createdAt: at(1) }, o);
const INVOICES = [
  inv('i1', 'f1', 10000, 1500, { status: 'partial', payments: [{ amount: 8500, at: at(23) }], dueDate: '2026-12-18', invoiceNumber: 'EX-1' }),
  inv('i2', 'f2', 4000, 0, { payments: [{ amount: 4000, at: at(24) }] }),
  inv('i3', 'f3', 3000, 0, { payments: [{ amount: 3000, at: at(5) }] }),
  inv('i4', 'w1', 8000, 4000, { status: 'partial', payments: [{ amount: 4000, at: at(22) }], dueDate: '2027-01-15' }),
  inv('i5', 'w2', 6250, 6250, { status: 'draft' }),                                            // never sent: not owed
  inv('i6', 'k1', 9000, 9000, { dueDate: '2026-12-10' }),
  inv('i7', 'f1', 10000, 1500, { source: 'external', externalNumber: '#ex-1', dueDate: '2026-12-18' }),   // a linked copy of i1
  inv('i8', 'w3', 700, 700, { status: 'void' }),
];
const cost = (id, leadId, category, dollars, o) => Object.assign({ id, leadId, companyId: OWNER, userId: OWNER, costType: 'direct', category, amountCents: dollars * 100, date: at(20) }, o);
const EXPENSES = [
  cost('e1', 'f1', 'materials', 2500), cost('e2', 'f1', 'subcontractor', 2175),
  cost('e3', 'f1', 'materials', 999, { deleted: true }),
  cost('e4', 'f2', 'materials', 1200),
];
// Yelp typed for December ($310 is $10 a day); Thumbtack not typed.
const SPEND = { '2026-12': { yelp: 31000 } };

const clone = (x) => JSON.parse(JSON.stringify(x));
const world = (over) => Object.assign({ leads: clone(LEADS), jobsByLead: clone(JOBS), invoices: clone(INVOICES), expenses: clone(EXPENSES), spendMonths: clone(SPEND), nowMs: NOW, tz: TZ }, over);

module.exports = { NOW, OWNER, TZ, at, world };

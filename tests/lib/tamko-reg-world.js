/**
 * tests/lib/tamko-reg-world.js: made-up finished roofs for the TAMKO registration suites (J-090).
 * No real customer, address or price. `today` is 2027-01-15.
 */
'use strict';
const PARTS = ['RFG SYN-TAMKO', 'RFG IWS-TAMKO', 'RFG STRT-TAMKO', 'RFG RIDG-TAMKO'];
const TITAN = 'RFG 240-TAMKO-TITAN', FLEX = 'RFG 240-TAMKO-SFFLEX', HAIL = 'RFG 240-TAMKO-HAIL', HERITAGE = 'RFG 240-TAMKO-HERITAGE', GAF = 'RFG 240-GAF-HDZ';
const at = (d) => d + 'T17:00:00Z';
const rows = (shingle, parts) => [shingle].concat(PARTS.slice(0, parts == null ? 4 : parts)).map((code) => ({ code, desc: code }));

const leads = [], estimates = [], invoices = [];
/** One customer with one roof. o: { stage, finished, code, tier, parts, owed, lead: {}, est: {} } */
function add(id, first, last, o) {
  leads.push(Object.assign({ id, userId: 'owner-1', companyId: 'owner-1', firstName: first, lastName: last, activeJobId: 'j1', stage: o.stage || 'closed', subType: 'full_replace' },
    o.finished ? { installCompletedAt: at(o.finished) } : {}, o.lead || {}));
  if (o.code !== null) estimates.push(Object.assign({ id: 'est-' + id, leadId: id, tier: o.tier || 'better', status: 'signed', createdAt: at('2026-07-01'), rows: rows(o.code || TITAN, o.parts) }, o.est || {}));
  invoices.push({ id: 'inv-' + id, leadId: id, status: o.owed ? 'sent' : 'paid', total: 1000, amountPaid: o.owed ? 400 : 1000, balance: o.owed ? 600 : 0 });
}
add('late', 'Pat', 'Example', { finished: '2026-09-20', code: FLEX, tier: 'best' });
add('nodate', 'Sam', 'Sample', { code: TITAN });
add('ready', 'Lee', 'Madeup', { finished: '2026-12-10', code: TITAN });
add('ready2', 'Robin', 'Testcase', { finished: '2026-11-20', code: HAIL, tier: 'beyond' });
add('unpaid', 'Alex', 'Placeholder', { stage: 'install_complete', finished: '2027-01-05', code: FLEX, tier: 'best', owed: true });
add('unpaidsoon', 'Drew', 'Notreal', { stage: 'install_complete', finished: '2026-10-25', code: TITAN, owed: true, parts: 2 });
add('done1', 'Kim', 'Fictional', { finished: '2026-12-01', code: TITAN, lead: { warrantyReg: { maker: 'tamko', status: 'registered', registeredOn: '2027-01-08', finishedOn: null } } });
add('done2', 'Jess', 'Pretend', { finished: '2026-08-01', code: TITAN, lead: { warrantyReg: { maker: 'tamko', status: 'registered', registeredOn: '2026-09-30', finishedOn: null } } });
add('heritage', 'Casey', 'Invented', { finished: '2026-12-20', code: HERITAGE, tier: 'good' });
add('gaf', 'Gail', 'Other', { finished: '2026-12-20', code: GAF });
add('economy', 'Eve', 'Economy', { finished: '2026-12-20', code: HERITAGE, tier: 'economy', parts: 0 });
add('noest', 'Quinn', 'Unknown', { finished: '2026-06-01', code: null });
add('old', 'Olive', 'Older', { finished: '2026-12-05', code: null, lead: { subType: '' } });
add('open', 'Ona', 'Going', { stage: 'install_in_progress', code: TITAN });

module.exports = { TODAY: '2027-01-15', PARTS, TITAN, FLEX, HAIL, HERITAGE, GAF, at, rows, leads, estimates, invoices };

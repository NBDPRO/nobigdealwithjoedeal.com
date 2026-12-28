#!/usr/bin/env node
/*
 * tamko-registrations-2026-12-28.test.js: the TAMKO registration tracker's rules (flag tamkoRegistrations, J-090)
 * and the two price lines that read like a registration charge. The screen has its own suite,
 * tamko-registrations-ui-2026-12-28.test.js (browser).
 *
 * Every customer is made up (lib/tamko-reg-world.js). Run: node tests/tamko-registrations-2026-12-28.test.js
 */
'use strict';
const { read, suite, stripJsComments, loadInVm } = require('./lib/src-kit');
const L = require('../docs/pro/js/tamko-registrations-logic.js');
const RS = require('../docs/pro/js/roof-systems.js');
const JC = require('../docs/pro/js/job-closeout.js');
const W = require('./lib/tamko-reg-world');
const { ok, section, done } = suite('TAMKO registration tracker');

const owes = (id) => W.invoices.some((i) => i.leadId === id && i.status !== 'paid');
const ctx = (o) => Object.assign({ RS, today: W.TODAY, isFinished: JC.isFinishedJob, isPaid: (c) => !owes(c.id) }, o);
const lead = (id) => W.leads.find((l) => l.id === id);
const row = (id, over, est, o) => L.rowFor(Object.assign({}, lead(id), over), est || W.estimates, ctx(o));
const state = (r) => (r === null ? null : r.unknown ? 'unknown' : r.state);

section('Which roofs');
ok('Titan XT, StormFighter FLEX and HailGuard are tracked', ['ready', 'late', 'ready2'].map((i) => row(i).shingle).join('|') === 'TAMKO Titan XT|TAMKO StormFighter FLEX|TAMKO HailGuard');
ok('a GAF roof is not', row('gaf') === null);
ok('an Economy roof is not (no shingle line named, no TAMKO parts)', row('economy') === null);
ok('a roof that is not finished is not', row('open') === null);
ok('deleted, archived, sample, test and prospect cards never count', ['deleted', 'archived', 'isSample', '_test', 'isProspect'].every((f) => row('ready', { [f]: true }) === null));
ok('a finished roof with no estimate asks, it does not guess', state(row('noest')) === 'unknown');
ok('a finished repair with no estimate is left out', row('noest', { subType: 'repair' }) === null);
ok('a Full Replacement work type is a roof too, unless the trades say otherwise', state(row('old', { workType: 'full_replacement' })) === 'unknown' && state(row('old', { workType: 'full_replacement', trades: ['roofing', 'gutters'] })) === 'unknown' &&
  row('old', { workType: 'full_replacement', trades: ['siding'] }) === null && row('old', { workType: 'repair', trades: ['roofing'] }) === null);
const typed = [{ id: 'e', leadId: 'ready', status: 'signed', rows: [{ code: 'CUSTOM', desc: 'TAMKO Titan XT shingles, Black Walnut' }] }];
ok('a hand-typed line is read by its words', row('ready', {}, typed).shingle === 'TAMKO Titan XT');
ok('fewer than 3 kinds of TAMKO parts is flagged, not hidden', row('unpaidsoon').partsShort === true && row('unpaidsoon').parts === 2 && row('ready').partsShort === false);

section('Heritage: on TAMKO\'s public list, not promised on the quote');
ok('finished since Nov 1, 2026 with the parts: shown as extra', row('heritage').extra === true && state(row('heritage')) === 'ready');
ok('finished before that date: left out', row('heritage', { installCompletedAt: W.at('2026-10-31') }) === null);
ok('never shown as late', row('heritage', {}, null, { today: '2027-04-01' }) === null);
ok('without 3 kinds of parts: left out', row('heritage', {}, [{ id: 'e', leadId: 'heritage', tier: 'good', rows: W.rows(W.HERITAGE, 2) }]) === null);

section('The finish date is never guessed');
ok('no date on file: the roof asks for one', state(row('nodate')) === 'no_date' && row('nodate').deadline === '' && row('nodate').daysLeft === null);
ok('the sale, close and stage dates are not finish dates', state(row('nodate', { closedAt: W.at('2026-10-01'), stageStartedAt: W.at('2026-10-01'), completedAt: W.at('2026-10-01') })) === 'no_date');
ok('a job loaded from a payment record only knows the payment day', state(row('ready', { completedBackfill: { date: '2026-12-10', reason: 'payment_backfill' } })) === 'no_date' && row('ready', { paymentBackfill: true }).finishedFrom === 'payment');
ok('the owner\'s typed day wins', row('late', { warrantyReg: { maker: 'tamko', status: 'tracking', finishedOn: '2026-12-01' } }).finished === '2026-12-01');
ok('the day typed for a job that skipped scheduling is used', row('nodate', { completedBackfill: { date: '2026-12-02', reason: 'missed_scheduling' } }).finished === '2026-12-02');
ok('else the first move to Install Done in the history', row('nodate', { stageHistory: [{ to: 'install_complete', timestamp: W.at('2026-11-03') }, { to: 'install_complete', timestamp: W.at('2026-12-03') }] }).finished === '2026-11-03');
ok('another job of the customer never borrows the main job\'s typed day', L.finishOf({ _jobId: 'j2', completedBackfill: { date: '2026-12-02', reason: 'missed_scheduling' } }).day === '');
ok('a nonsense stamp is no date', L.finishOf({ installCompletedAt: 'soon' }).day === '' && !L.isDay('2027-02-30') && !L.isDay('2027-2-3'));

section('90 days and paid in full');
const on = (d) => row('ready', { installCompletedAt: W.at('2026-10-17') }, null, { today: d });
ok('the deadline is the finish day plus 90', on('2026-12-01').deadline === '2027-01-15');
ok('day 90 still counts, day 91 is past', on('2027-01-15').daysLeft === 0 && state(on('2027-01-15')) === 'ready' && state(on('2027-01-16')) === 'overdue' && on('2027-01-16').daysLeft === -1);
ok('ready only once paid in full', state(row('unpaid')) === 'waiting' && state(row('unpaid', { }, null, { isPaid: () => true })) === 'ready');
ok('an unknown payment is never ready', state(row('ready', {}, null, { isPaid: () => undefined })) === 'waiting');
ok('past the 90 days shows even when unpaid', state(row('unpaid', { installCompletedAt: W.at('2026-08-01') })) === 'overdue');
ok('days are calendar days across the clock change', L.daysBetween('2026-10-30', '2026-11-03') === 4 && L.addDays('2026-10-30', 4) === '2026-11-03');

section('The list and the count');
const v = L.build(W.leads, W.estimates, ctx());
ok('most pressing first', v.rows.map((r) => r.leadId).join() === 'late,nodate,ready2,ready,heritage,unpaidsoon,unpaid,done1,done2', v.rows.map((r) => r.leadId).join());
ok('unknown roofs are listed apart', v.unknown.map((r) => r.leadId).join() === 'noest');
ok('a finished job nothing marks as a roof can be added by hand', v.others.map((r) => r.leadId).join() === 'old' && state(row('old', { warrantyReg: { maker: 'tamko', status: 'tracking' } })) === 'ready');
ok('the count is this year only', v.year.count === 1 && v.year.from === '2027-01-01' && v.year.to === '2027-12-31');
const mid = L.build(W.leads, W.estimates, ctx({ settings: L.settingsOf({ tamkoRegistrations: { goal: 3, startMonth: 9 } }) })).year;
ok('a company can start its year in another month', mid.count === 2 && mid.from === '2026-09-01' && mid.to === '2027-08-31' && mid.goal === 3);
ok('attention: late, no date, ready, and unpaid with 14 days or fewer', v.attention === 6, v.attention);
ok('no goal is made up when none is typed', v.year.goal === null && [0, -1, 2.5, 'x', 1e6].every((g) => L.settingsOf({ tamkoRegistrations: { goal: g } }).goal === null));
ok('a leap-day finish still lands', L.addDays('2028-02-29', 90) === '2028-05-29');

section('Two jobs for one customer');
const second = Object.assign({}, lead('ready'), { _jobId: 'j2', installCompletedAt: W.at('2027-01-02') });
ok('the second job does not borrow the first job\'s quote', state(L.rowFor(second, W.estimates, ctx())) === 'unknown');
const own = W.estimates.concat({ id: 'e2', leadId: 'ready', jobId: 'j2', tier: 'best', status: 'signed', rows: W.rows(W.FLEX) });
ok('it reads its own', L.rowFor(second, own, ctx()).shingle === 'TAMKO StormFighter FLEX' && L.rowFor(second, own, ctx()).key === 'ready:j2');
ok('and the first job keeps its own', row('ready', {}, own).shingle === 'TAMKO Titan XT');
ok('the field travels with the job in all three lists', ['functions/jobs-logic.js', 'docs/pro/js/jobs-store.js', 'docs/pro/js/today-plan.js'].every((f) => /'warrantyReg'/.test(stripJsComments(read(f)))));

section('What a tap saves');
const meta = { uid: 'owner-1', today: W.TODAY, at: 'now' };
const ch = (card, act, d) => L.change(card, act, d, meta);
ok('registering keeps the typed finish day', JSON.stringify(ch({ warrantyReg: { maker: 'tamko', status: 'tracking', finishedOn: '2026-12-01' } }, 'register', '2027-01-10').value) ===
  JSON.stringify({ maker: 'tamko', status: 'registered', registeredOn: '2027-01-10', finishedOn: '2026-12-01', by: 'owner-1', at: 'now' }));
ok('a future, missing or impossible day is refused', ['2027-01-16', '', '2027-02-30', '1999-01-01'].every((d) => ch(lead('ready'), 'register', d).error && ch(lead('ready'), 'finished', d).error));
ok('registered before it was finished is refused', !!ch(lead('ready'), 'register', '2026-12-09').error && !ch(lead('ready'), 'register', '2026-12-10').error);
ok('finished after it was registered is refused', !!ch(lead('done1'), 'finished', '2027-01-09').error);
ok('undo and skip clear the registered day', ch(lead('done1'), 'undo').value.registeredOn === null && ch(lead('done1'), 'skip').value.status === 'skipped');
ok('an unknown act saves nothing', !!ch(lead('ready'), 'pay').error);
ok('"Not TAMKO" takes the roof off the unknown list', state(row('noest', { warrantyReg: ch(lead('noest'), 'skip').value })) === 'skipped');
ok('"TAMKO roof" starts tracking it', state(row('noest', { warrantyReg: ch(lead('noest'), 'track').value })) === 'overdue');

section('What stays out');
const files = ['docs/pro/js/tamko-registrations.js', 'docs/pro/js/tamko-registrations-logic.js'].map((f) => stripJsComments(read(f)));
ok('nothing in it sends, mails, texts, fetches or calls a server function', files.every((s) => !/fetch\(|httpsCallable|callable\(|sendBeacon|XMLHttpRequest|mailto:|sms:|tel:/.test(s)));
ok('no yearly goal, fee or papers list is written into the code', files.every((s) => !/\bgoal\s*[:=]\s*[1-9]/.test(s) && !/\$\s*\d/.test(s) && !/distributor/i.test(s)));
ok('no inline handler in its markup', files.every((s) => !/\son[a-z]+=/.test(s)));

section('The two price lines');
const STACK = ['estimate-config', 'product-data', 'roofivent-catalog', 'estimate-labor-catalog', 'estimate-builder-v2', 'roof-systems', 'estimate-catalog-xactimate', 'estimate-logic-engine', 'job-templates-data', 'job-templates'];
function world(platform) {
  const w = { localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, NBDTenantRules: { isPlatformTenant: () => platform }, addEventListener() {} };
  w.window = w;
  const quiet = { log() {}, warn() {}, error() {}, info() {}, debug() {} };
  loadInVm(STACK.map((f) => 'docs/pro/js/' + f + '.js'), { window: w, localStorage: w.localStorage, console: quiet, navigator: {}, setTimeout,
    document: { createElement: () => ({ style: {}, classList: { add() {} }, appendChild() {}, setAttribute() {} }), addEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [] } });
  return w;
}
const nbd = world(true), other = world(false);
const resolve = (w, id, code, mode) => {
  const items = w.JobTemplates.get(id).items, i = items.findIndex((x) => x.code === 'RFG 240-GAF-UHDZ');
  return w.JobTemplates.resolveSelection([{ templateId: id, itemChoices: i < 0 ? {} : { [i]: { brandCode: code } } }], { tier: 'best', jobMode: mode });
};
const jsp = (r) => r.lines.find((l) => l.code === 'LAB JSP-SYS');
const FULL = 'Jobsite Protection & Warranty Registration';
const cash = resolve(nbd, 'jt_fr_asphalt_best', W.FLEX, 'cash');
ok('a TAMKO roof sold as one package: the line has no price and no longer says registration', jsp(cash).retailPerUnit === 0 && !/registration/i.test(jsp(cash).name), jsp(cash).name);
ok('no line on that quote says registration', !cash.lines.some((l) => /registration/i.test(l.name)));
ok('a GAF roof keeps its line (GAF System Plus is in that package)', jsp(resolve(nbd, 'jt_fr_asphalt_best', 'RFG 240-GAF-UHDZ', 'cash')).name === FULL);
const ins = resolve(nbd, 'jt_fr_asphalt_best', W.FLEX, 'insurance');
ok('where the line carries a price, its name still says what is charged', jsp(ins).retailPerUnit > 0 && jsp(ins).name === FULL);
ok('another company\'s quote is untouched', jsp(resolve(other, 'jt_fr_asphalt_best', W.FLEX, 'cash')).name === FULL);
ok('the total is the same as with the old name (only the name moved)', cash.totals.total === resolve(other, 'jt_fr_asphalt_best', W.FLEX, 'cash').totals.total, [cash.totals.total]);
ok('"Manufacturer Warranty Registration" is off this company\'s pickers', !nbd.NBD_XACT_CATALOG.search('warranty registration').some((i) => i.code === 'WAR MFG') && nbd.NBD_XACT_CATALOG.find('WAR MFG').name === 'Manufacturer Warranty Registration');
ok('and still on another company\'s', other.NBD_XACT_CATALOG.search('warranty registration').some((i) => i.code === 'WAR MFG'));
ok('the Warranty Compliance check keeps its line and total', resolve(nbd, 'jt_mt_warranty_compliance', null, 'cash').lines.some((l) => l.code === 'WAR MFG') &&
  ['cash', 'insurance'].every((m) => resolve(nbd, 'jt_mt_warranty_compliance', null, m).totals.total === resolve(other, 'jt_mt_warranty_compliance', null, m).totals.total));
done();

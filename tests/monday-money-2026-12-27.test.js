/**
 * tests/monday-money-2026-12-27.test.js — the owner's Monday money email (J-058):
 * functions/monday-money-logic.js (the figures and the words) and
 * functions/monday-money.js (the run).
 *
 * What must hold:
 *   a. each figure is the one its own screen shows, run here on the same
 *      made-up company: the spend keys, the job cost rules, the linked-invoice
 *      rule and the collected money are the browser's own;
 *   b. "could not read" is said, never $0, and a job with a cost missing never
 *      gets a margin;
 *   c. off = no email at all; on = one email, to the owner's own address, and
 *      nothing written; no name or amount in a log line;
 *   d. names are escaped.
 *
 * Synthetic data only (public repo). Zero deps.
 * Run: node tests/monday-money-2026-12-27.test.js
 */
'use strict';
const path = require('path');
const Module = require('module');
const K = require('./lib/src-kit');
const W = require('./lib/monday-money-world');

const T = K.suite('MONDAY MONEY EMAIL (2026-12-27)');
const { ok, section } = T;
const ROOT = K.ROOT;
const F = (f) => path.join(ROOT, 'functions', f);
const eq = (name, got, want) => ok(name, JSON.stringify(got) === JSON.stringify(want), JSON.stringify(got) + ' want ' + JSON.stringify(want));

const LOGS = [];
const crons = [];
const logger = { info: (...a) => LOGS.push(a), warn: (...a) => LOGS.push(a), error: (...a) => LOGS.push(a) };
const origLoad = Module._load;
Module._load = function (request) {
  if (request === './integrations/heartbeat') return { onSchedule: (o, fn) => { crons.push(o); return fn; } };
  if (request === 'firebase-functions/v2') return { logger };
  if (request === 'firebase-functions/params') return { defineSecret: (name) => ({ name }) };
  if (request === 'firebase-admin/firestore') return { getFirestore: () => null };
  if (request === 'resend') return { Resend: class {} };
  return origLoad.apply(this, arguments);
};
const M = require(F('monday-money-logic.js'));
const RUN = require(F('monday-money.js'));
const build = (over) => M.build(W.world(over));
const src = (d, k) => d.sources.rows.find((r) => r.key === k) || {};
const text = (d) => M.render(d).text;

section('a. The figures are the screens\' own');
{
  const d = build();
  eq('the week is last Monday to Sunday', [d.week.from, d.week.to], ['2026-12-21', '2026-12-27']);
  const FIXER = require(path.join(ROOT, 'docs/pro/js/lead-source-fixer.js'));
  eq('spend keys equal the Weekly tab\'s', M.SPEND_KEY, FIXER.SPEND_KEY);
  ok('the job cost rules are a byte-identical copy of the browser\'s', K.read('functions/job-cost-audit-logic.js') === K.read('docs/pro/js/job-cost-audit-logic.js'));

  const XI = require(path.join(ROOT, 'docs/pro/js/external-invoice.js'));
  const tricky = W.world().invoices.concat([
    { id: 'p1', leadId: 'a', source: 'external', externalNumber: 'A  12' }, { id: 'p2', leadId: 'a', source: 'external', externalNumber: '# a 12' },
    { id: 'p3', leadId: 'a', source: 'external', externalNumber: 'A12' }, { id: 'p4', leadId: 'b', source: 'external', externalNumber: 'a 12' },
    { id: 'q1', leadId: 'c', invoiceNumber: 'Z9', status: 'uncollectible' }, { id: 'q2', leadId: 'c', source: 'external', externalNumber: 'Z9' },
    { id: 'q3', leadId: 'e', stripeInvoiceNumber: 'S1' }, { id: 'q4', leadId: 'e', source: 'external', invoiceNumber: 's1' },
    { id: 'q5', leadId: 'g', paper: { invoice: { instanceId: 'P7' } } }, { id: 'q6', leadId: 'g', source: 'external', externalNumber: 'P7' },
  ]);
  eq('a linked copy is dropped by the invoice list\'s own rule', [...M.shadowedExternalIds(tricky)].sort(), Object.keys(XI.shadowedExternalIds(tricky)).sort());

  eq('Thumbtack: not typed in, so the prices on its own leads', [src(d, 'thumbtack_paid').leads, src(d, 'thumbtack_paid').spend], [3, { basis: 'leads', cents: 7550, priced: 2, unpriced: 1 }]);
  eq('Yelp: the month typed in, split by day', [src(d, 'yelp').leads, src(d, 'yelp').spend], [1, { basis: 'typed', cents: 7000 }]);
  eq('won last week by source, a repeat customer\'s second job included', d.sources.rows.filter((r) => r.won).map((r) => [r.key, r.won, r.wonCents]).sort(),
    [['google', 1, 600000], ['referral', 1, 1250000], ['yelp', 1, 800000]]);

  eq('finished last week: an edit to an old job does not bring it back', d.margins.recent.map((j) => j.id), ['f1', 'f2']);
  eq('the margin: collected minus every live cost', [d.margins.recent[0].gmPct, d.margins.recent[0].grossProfitCents, d.margins.recent[0].band], [45, 382500, 'under']);
  const rev = {};
  const win = { addEventListener() {}, setTimeout };
  require('vm').runInNewContext(K.read('docs/pro/js/collected-revenue.js'), { window: win, console, setTimeout, Date, Promise, document: undefined });
  Object.assign(rev, win.NBDRevenue && win.NBDRevenue.collectedByLead(W.world().invoices.filter((i) => i.payments), null, null));
  eq('collected money equals the browser\'s', [d.margins.recent[0].collectedCents, d.margins.recent[1].collectedCents], [Math.round(rev.f1 * 100), Math.round(rev.f2 * 100)]);

  eq('unpaid: drafts, voids and the linked copy left out; biggest first', d.owed.rows.map((r) => [r.leadId, r.cents, r.days, r.held]),
    [['k1', 900000, 0, true], ['w1', 400000, 0, false], ['f1', 150000, 10, false]]);
  ok('a Kentucky job on hold says not to ask yet, and is not called late', /Ona Hold: \$9,000, on a Kentucky hold, so don't ask for payment yet/.test(text(d)));
  ok('the top line', text(d).includes('You spent at least $145.50 on leads, won 3 jobs and are owed $14,500.'), text(d).slice(0, 200));
}

section('b. Missing is said, never guessed');
{
  const d = build();
  eq('a finished job with a cost missing has no margin', d.margins.recent[1].gmPct, null);
  eq('every finished job without a margin is listed', d.margins.missing.map((j) => [j.id, j.missing]), [['f2', ['sub']], ['f3', ['sub', 'materials']]]);
  ok('and the total counts only the complete one', /from 1 job with every cost in/.test(text(d)));

  const none = build({ spendMonths: {}, leads: W.world().leads.filter((l) => l.confirmedSource === 'referral') });
  ok('nothing typed: "not typed in", and the top line has no dollar figure for it', /Yelp: December not typed in/.test(text(none)) && /^Your lead spend isn't in yet, won/m.test(text(none)), text(none).slice(0, 400));
  ok('and it asks for it', /Type in Thumbtack's spend for December, and Yelp's spend for December/.test(text(none)), text(none).slice(0, 400));

  const unread = text(build({ spendMonths: null, invoices: null, expenses: null, jobsByLead: null }));
  ok('spend that could not be read says so', /Yelp: Could not read/.test(unread) && /Your lead spend isn't in yet/.test(unread), unread.slice(0, 400));
  ok('invoices that could not be read: no $0 owed, no margin', /Unpaid balances could not be read\./.test(unread) && /no margin is shown\. This is not \$0/.test(unread) && !/are owed/.test(unread));
  ok('jobs that could not be read: wins may be low', /wins may be low/.test(unread));
  ok('costs alone unread: still no margin', build({ expenses: null }).margins === null);

  const cut = build({ nowMs: Date.UTC(2027, 0, 4, 12, 45), spendMonths: { '2026-12': { yelp: 31000 } } });
  eq('a week over two months with one typed is a part', [cut.week.from, src(cut, 'yelp').spend], ['2026-12-28', { basis: 'part', cents: 4000, missing: ['2027-01'] }]);
  ok('and is worded as one', /Yelp: \$40 so far, January not typed in/.test(text(cut)));

  const quiet = text(build({ leads: [], jobsByLead: {}, invoices: [], expenses: [] }));
  ok('an empty company still gets a plain email', /No jobs were marked finished last week/.test(quiet) && /Nobody owes you money on an invoice/.test(quiet) && !/NaN|undefined|null/.test(quiet), quiet);
  ok('no NaN or undefined in the full one', !/NaN|undefined|null/.test(M.render(build()).html));
}

section('c. The run');
function fakeDb(over) {
  const w = W.world(), reads = [], writes = [];
  const o = Object.assign({ email: 'owner@example.com', fail: null }, over);
  const other = [{ id: 'z1', firstName: 'Zed', lastName: 'Othercompany', companyId: 'other', userId: 'other', stage: 'closed', confirmedSource: 'yelp', createdAt: W.at(22) }];
  const DOCS = Object.assign({ leads: w.leads.concat(other), invoices: w.invoices, expenses: w.expenses }, o.docs);
  const snap = (rows, mk) => ({ docs: rows.map((r) => Object.assign({ id: r.id, data: () => r }, mk && mk(r))) });
  const no = (what) => () => { writes.push(what); throw new Error('no writes'); };
  const q = (name, rows, mk) => ({
    where: (f, op, v) => ({
      where: (f2, op2, v2) => q(name, rows.filter((r) => r[f2] === v2), mk).where(f, op, v),
      get: async () => { reads.push(name + '.' + f + '=' + v); if (o.fail === name) throw new Error('denied'); return snap(rows.filter((r) => r[f] === v), mk); },
    }),
    get: async () => { reads.push(name); if (o.fail === name) throw new Error('denied'); return snap(rows, mk); },
    add: no(name), doc: no(name),
  });
  const jobs = [].concat(...Object.keys(w.jobsByLead).map((l) => w.jobsByLead[l].map((j) => Object.assign({ _lead: l }, j))));
  return {
    reads, writes,
    collection: (c) => q(c, DOCS[c] || []),
    collectionGroup: (c) => q(c, c === 'jobs' ? jobs : [], (j) => ({ ref: { parent: { parent: { id: j._lead } } } })),
    batch: no('batch'), runTransaction: no('transaction'),
    doc: (p) => ({
      get: async () => {
        reads.push(p);
        if (o.fail === p) throw new Error('denied');
        const v = { ['users/' + W.OWNER]: { email: o.email }, ['companies/' + W.OWNER + '/owner_numbers/lead_spend']: { months: w.spendMonths }, ['companyProfile/' + W.OWNER]: {} }[p];
        return { exists: !!v, data: () => v };
      },
      set: no(p), update: no(p), create: no(p),
    }),
  };
}
async function go(over, dbOver) {
  const sent = [], db = fakeDb(dbOver);
  LOGS.length = 0;
  const run = () => RUN._test.runMondayMoney(Object.assign({ db, nowMs: W.NOW, live: true, apiKey: 'k', from: 'Shop <shop@example.com>', owner: W.OWNER, log: logger,
    makeResend: () => ({ emails: { send: async (m) => { sent.push(m); return { data: { id: '1' } }; } } }) }, over));
  let r = null, err = null;
  try { r = await run(); } catch (e) { err = e; }
  return { r, err, sent, db };
}

(async () => {
  {
    const { r, sent, db } = await go({ live: false });
    ok('off: nothing is sent', r.status === 'dry-run' && sent.length === 0);
    ok('off: counts only, no name and no amount', r.leads === 5 && r.costsMissing === 2 && !/Sample|Finished|Example|Hold|Repeat|cents|\$/.test(JSON.stringify([r, LOGS])), JSON.stringify(r));
    eq('nothing is written', db.writes, []);
  }
  {
    const { r, sent, db } = await go();
    ok('on: one email', r.status === 'sent' && sent.length === 1);
    eq('to the owner\'s own address and nobody else', [sent[0].to, sent[0].cc, sent[0].bcc, Object.keys(sent[0]).sort()], ['owner@example.com', undefined, undefined, ['from', 'html', 'subject', 'text', 'to']]);
    eq('labelled as a system email', sent[0].subject, '[NBD Pro System] Monday money, Dec 21 to 27');
    ok('the same figures as the rules', sent[0].text === M.render(build()).text);
    ok('every query is held to the owner\'s company', db.reads.filter((x) => x.includes('=')).every((x) => x.endsWith('=' + W.OWNER) || x === 'alert_outbox.companyId=null') && !/Othercompany/.test(sent[0].html), db.reads.join(' '));
    eq('nothing is written', db.writes, []);
  }
  {
    // Pay still owed to the crew (2026-12-31): a cost of the job before it is paid, and unreadable is never "nothing owed".
    const full = M.build(W.world()).margins.all.find((j) => j.status === 'ok'), co = 'companies/' + W.OWNER;
    const who = { subId: 's1', name: 'Marco Sample', basis: 'job', payCents: 12300 };
    const docs = { [co + '/subs']: [{ id: 's1', name: 'Marco Sample' }], [co + '/jobCrewPay']: [{ id: full.id, leadId: full.id, jobId: null, planState: 'people', plan: [who], didState: 'people', did: [who] }] };
    const got = await RUN._test.gather(fakeDb({ docs }), W.OWNER, W.NOW, logger), then = M.build(got).margins.all.find((j) => j.id === full.id);
    eq('pay still owed comes off that job\'s profit, and nobody\'s name is in the email', [then.costCents - full.costCents, full.grossProfitCents - then.grossProfitCents, /Marco/.test(M.render(M.build(got)).text)], [12300, 12300, false]);
    const down = await go({}, { fail: co + '/jobCrewPay' });
    ok('pay owed unread: no margin is shown', down.sent.length === 1 && /no margin is shown/.test(down.sent[0].text));
  }
  {
    const a = await go({}, { email: 'not an address' });
    ok('no owner address: nothing sent', a.r.status === 'no-email' && !a.sent.length);
    const b = await go({ apiKey: '' });
    ok('no mail key: nothing sent', b.r.status === 'no-key' && !b.sent.length);
    const c = await go({}, { fail: 'leads' });
    ok('customers unread: the run fails and mails nothing', !!c.err && !c.sent.length);
    const d = await go({}, { fail: 'expenses' });
    ok('costs unread: the email goes and says so', d.sent.length === 1 && /no margin is shown/.test(d.sent[0].text));
    const e = await go({}, { fail: 'companies/' + W.OWNER + '/owner_numbers/lead_spend' });
    ok('spend unread: the email goes and says so', e.sent.length === 1 && /Yelp: Could not read/.test(e.sent[0].text));
    const f = await go({ makeResend: () => ({ emails: { send: async () => ({ data: null, error: { message: 'bounced' } }) } }) });
    ok('a refused email fails the run, so it is noticed', !!f.err && /mondayMoneyEmail/.test(f.err.message));
  }
  {
    eq('Mondays, 7:45 AM Eastern', [crons.length, crons[0].schedule, crons[0].timeZone], [1, '45 7 * * 1', 'America/New_York']);
    ok('on in production since 2026-12-27 (Joe)', /^MONDAY_MONEY_ENABLED=true$/m.test(K.lf(K.read('functions/.env.nobigdeal-pro'))));
    ok('only the exact word "true" turns it on', /process\.env\.MONDAY_MONEY_ENABLED === 'true'/.test(K.read('functions/monday-money.js')));
  }

  section('d. Names are data');
  {
    const w = W.world();
    w.leads.find((l) => l.id === 'f1').firstName = '<img src=x onerror=1>';
    const m = M.render(M.build(w));
    ok('a name is escaped', !/<img/.test(m.html) && /&lt;img/.test(m.html));
  }
  T.done();
})();

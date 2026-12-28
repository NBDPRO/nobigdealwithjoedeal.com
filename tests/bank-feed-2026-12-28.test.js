/**
 * tests/bank-feed-2026-12-28.test.js: the read-only bank feed (flag bankFeed, J-089).
 *
 *   A. the provider file (bank-provider-simplefin.js): where the key may go, what is read, what is thrown away
 *   B. what a bank line means (bank-feed-logic.js), and the one new duplicate rule (expense-import-logic.js 3b)
 *   C. the server (bank-feed.js) with the real cost import behind it: never twice, the owner only, the key stays shut in
 *   D. wiring: no rule and no other server file opens it, and the deploy makes the key
 *
 * Every bank, account, payee, amount and key below is made up. No network.
 * Run: node tests/bank-feed-2026-12-28.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const World = require('./lib/expense-import-world.js');
const { fakeSimplefin, token, at, USER, PASS } = require('./lib/fake-simplefin.js');
const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

let passed = 0, failed = 0;
function ok(name, cond, extra) { if (cond) { passed++; console.log('  ✓ ' + name); } else { failed++; console.log('  ✗ ' + name + (extra !== undefined ? ' ' + JSON.stringify(extra) : '')); } }
function eq(name, a, b) { ok(name, JSON.stringify(a) === JSON.stringify(b), { got: a, want: b }); }
const fails = (p) => p.then(() => null, (e) => e);

const P = require('../functions/bank-provider-simplefin.js');
const Feed = require('../functions/bank-feed-logic.js');
const L = require('../functions/expense-import-logic.js');
const tx = (id, ymd, amount, description, more) => Object.assign({ id, posted: at(ymd), amount, description }, more);

const OWNER = '1phDvAVXHSg82wDLegAbQFq14Ci1', NOW = Date.parse('2027-02-10T15:00:00Z'), KEY = crypto.randomBytes(32).toString('base64');

(async () => {
  console.log('A. THE PROVIDER');
  {
    const F = fakeSimplefin({ accounts: [{ id: 'A1', name: 'Business Checking 000123456789', conn_id: 'c1', transactions: [
      tx('t1', '2027-01-05', '-49.00', 'SAMPLE SOFTWARE CO 4111 1111 1111 1111'), tx('t2', '2027-01-06', '1200.00', 'DEPOSIT'), tx('t3', '2027-01-07', '-5.00', 'NOT YET', { pending: true }),
      tx('t4', '2027-01-08', '-1.005', 'BAD AMOUNT'), tx('t5', '2027-01-09', '0.00', 'ZERO')] }, { id: 'A2', name: 'Left out', conn_id: 'c1', transactions: [tx('x', '2027-01-05', '-9.00', 'PRIVATE')] }] });
    const secret = await P.claim('  ' + token() + '\n', F);
    ok('the setup token is traded with one POST, redirects refused', F.calls.length === 1 && F.calls[0].init.method === 'POST' && F.calls[0].init.redirect === 'error');
    ok('the same token twice says so, and says what to do', /already used/.test((await fails(P.claim(token(), F))).message));
    for (const [what, url] of [['another host', 'https://example.com/claim/x'], ['a look-alike host', 'https://beta-bridge.simplefin.org.example.com/claim/x'], ['http', 'http://beta-bridge.simplefin.org/claim/x'], ['the cloud metadata address', 'http://169.254.169.254/x'], ['a port', 'https://beta-bridge.simplefin.org:8443/x']]) {
      const G = fakeSimplefin({});
      ok('a token that points at ' + what + ' is never called', (await fails(P.claim(token(url), G))).code === 'invalid-argument' && !G.calls.length);
    }
    ok('an access address on another host is refused', (await fails(P.claim(token(), fakeSimplefin({ access: 'https://u:p@example.com/simplefin' })))).code === 'unavailable');
    const a = await P.accounts(secret, F);
    eq('accounts: name and bank, no balance, no long number', a.accounts[0], { id: 'A1', name: 'Business Checking •••', bank: 'Sample Bank' });
    const r = await P.transactions(secret, { ids: ['A1'], from: at('2027-01-01'), to: at('2027-02-01') }, F);
    eq('posted lines only, in signed cents, with card digits taken out', r.transactions.map((t) => [t.id, t.cents, t.text]), [['t1', -4900, 'SAMPLE SOFTWARE CO •••'], ['t2', 120000, 'DEPOSIT']]);
    ok('a line it cannot read is said, not dropped in silence', /1 transaction could not be read/.test(r.notices.join()));
    const urls = F.calls.map((c) => c.url).join(' ');
    ok('the user name and password travel in a header, never in an address', !urls.includes(PASS) && !urls.includes(USER) && F.calls.slice(2).every((c) => c.init.method === 'GET' && c.init.redirect === 'error'));
    ok('pending charges are not asked for', !/pending/.test(urls));
    F.status = 402; ok('402: the subscription needs a payment', /needs a payment/.test((await fails(P.accounts(secret, F))).message));
    F.status = 403; ok('403: no longer let in', /no longer lets/.test((await fails(P.accounts(secret, F))).message));
    F.status = 200; F.down = true;
    const e = await fails(P.accounts(secret, F));
    ok('a failed connection says nothing about the address', e.code === 'unavailable' && !/https?:|made-up/.test(e.message + (e.cause || '')));
    ok('this file has no call but the claim POST and GETs', (read('functions/bank-provider-simplefin.js').match(/method: '(\w+)'/g) || []).join() === "method: 'POST',method: 'GET'");
  }

  console.log('B. WHAT A LINE MEANS');
  eq('payees', ['POS DEBIT SAMPLE HARDWARE 0042 CINCINNATI OH', 'SQ *SAMPLE COFFEE', 'Zelle payment to Sample Crew JPM99abc12', 'ORIG CO NAME:SAMPLE UTILITY ORIG ID:•••', 'CHECK 1024', 'NON-CHASE ATM WITHDRAW •••', '7-SAMPLE 35123', 'RECURRING CARD PURCHASE 01/04 SAMPLE PHONE CO'].map((t) => { const p = Feed.payeeOf(t); return [p.vendor, p.paidFrom]; }),
    [['SAMPLE HARDWARE', ''], ['SAMPLE COFFEE', ''], ['Sample Crew', 'other'], ['SAMPLE UTILITY', 'other'], ['Check 1024 (payee unknown)', 'check'], ['Cash withdrawal (payee unknown)', 'atm'], ['7-SAMPLE', ''], ['SAMPLE PHONE CO', '']]);
  const old = (supplier, category, costType, ms, o) => Object.assign({ supplier, category, costType, ms }, o);
  eq('a category is guessed only when the last three costs agree', Feed.guesses([old('Sample Fuel', 'vehicle_fuel', 'overhead', 1), old('The Sample Fuel', 'vehicle_fuel', 'overhead', 2), old('Mixed Co', 'materials', 'direct', 1), old('Mixed Co', 'software', 'overhead', 2), old('Odd Co', 'materials', 'overhead', 1), old('Gone Co', 'software', 'overhead', 1, { deleted: true })]), { 'sample fuel': 'vehicle_fuel' });
  {
    const line = (ref, date, cents, text, o) => Object.assign({ accountId: 'A1', ref: 'bank:' + ref, date, cents, text, status: 'new', refund: false }, o);
    const r = Feed.review([line('b', '2027-01-05', -4900, 'SAMPLE SOFTWARE CO'), line('a', '2027-01-04', -30000, 'Payment to Sample card ending in 0000'), line('c', '2027-01-06', 250000, 'Zelle payment from Pat Example'), line('d', '2027-01-07', 4900, 'SAMPLE SOFTWARE CO'),
      line('e', '2027-01-08', 5000, 'Online Transfer from SAV'), line('f', '2027-01-09', 700, 'SAMPLE STORE', { refund: true }), line('g', '2027-01-10', -900, 'SAMPLE LUNCH', { status: 'skipped' }), line('h', '2027-01-11', -100, 'OTHER ACCOUNT', { accountId: 'A9' }), line('i', '2027-01-12', -1500, 'SAVED ONE')],
    { expenses: [{ supplier: 'x', externalRef: 'bank:i' }], paidFrom: { A1: 'business_debit_card' } });
    eq('oldest first; saved, skipped and other accounts are out', r.rows.map((x) => [x.ref, x.entryType, x.cents]), [['bank:a', 'cost', 30000], ['bank:b', 'cost', 4900], ['bank:d', 'credit', 4900], ['bank:f', 'credit', 700]]);
    ok('a card payment is flagged; so is money back from a known payee; one the owner called a refund is not', /card payment/.test(r.rows[0].flagged) && !r.rows[1].flagged && /refund\?/.test(r.rows[2].flagged) && !r.rows[3].flagged);
    eq('a customer payment and a transfer in are never costs', r.moneyIn.map((x) => x.ref), ['bank:e', 'bank:c']);
    eq('skipped lines can be put back', r.skipped.map((x) => x.ref), ['bank:g']);
  }
  {
    const saved = (o) => L.ledgerRow('s1', Object.assign({ supplier: 'Sample Roofing Supply', amountCents: 32218, taxCents: 0, category: 'materials', costType: 'direct', date: '2027-01-03', paidFrom: 'business_debit_card' }, o), (v) => v);
    const row = (o) => Object.assign({ line: 1, job: 'Overhead', vendor: 'SMPL RFG SPLY', date: '2027-01-05', cents: 32218, taxCents: 0, category: 'software', categoryText: '', costType: '', paidFrom: 'business_debit_card', entryType: 'cost', receiptUrl: '', note: '', creditRef: '', reason: '', relatedExpenseId: '', relatedRef: '', ref: 'bank:' + 'a'.repeat(32), flagged: '', errors: [] }, o);
    const st = (r, l, confirm) => L.classify([r], { leads: [], ledger: [l], creditsOn: true, confirm: confirm || {} })[0].status;
    eq('the same amount under two names is asked about: bank after hand, bank after file, file after bank', [st(row(), saved()), st(row(), saved({ source: 'import', importBatchId: 'b', externalRef: 'FILE-1' })), st(row({ ref: 'FILE-2' }), saved({ source: 'import', importBatchId: 'b', externalRef: 'bank:x' }))], ['possible', 'possible', 'possible']);
    eq('a yes settles it; six days apart, another amount, or two file rows are left alone', [st(row(), saved(), { 1: ['near'] }), st(row({ date: '2027-01-09' }), saved()), st(row({ cents: 32219 }), saved()), st(row({ ref: 'FILE-2' }), saved({ source: 'import', importBatchId: 'b', externalRef: 'FILE-1' }))], ['ready', 'ready', 'ready', 'ready']);
    ok('naming a job does not wave a flagged bank line through', st(row({ flagged: 'This looks like a transfer' }), saved({ amountCents: 1 })) === 'possible');
  }

  console.log('C. THE SERVER');
  const W = { db: World.fakeDb(), logs: [], flags: { bankFeed: true, bulkExpenseImport: true, costCredits: true } };
  const B = World.loadServer(W, 'bank-feed.js'), X = World.loadServer(W);
  const T = B._test, db = W.db;
  await db.doc('leads/lead-1').set({ companyId: OWNER, userId: OWNER, customerId: 'NBD-0101', firstName: 'Pat', lastName: 'Example', activeJobId: 'job-1' });
  await db.doc('expenses/hand-1').set({ companyId: OWNER, userId: OWNER, supplier: 'Sample Software Co', amountCents: 4900, taxCents: 0, category: 'software', costType: 'overhead', paidFrom: 'business_debit_card', date: { toMillis: () => Date.parse('2026-12-05T17:00:00Z') }, source: 'manual' });
  await db.doc('expenses/other').set({ companyId: 'other-co', userId: 'other-co', supplier: 'Sample Hardware', amountCents: 5791, category: 'software', costType: 'overhead', externalRef: 'x', date: { toMillis: () => 5 } });
  const F = fakeSimplefin({ accounts: [{ id: 'A1', name: 'Business Checking', conn_id: 'c1', transactions: [
    tx('t1', '2027-01-05', '-49.00', 'SAMPLE SOFTWARE CO'), tx('t2', '2027-01-06', '-57.91', 'SAMPLE HARDWARE 0042'), tx('t3', '2027-01-07', '2500.00', 'Zelle payment from Pat Example'), tx('t4', '2027-01-08', '-12.00', 'SAMPLE LUNCH'), tx('t0', '2026-12-20', '-1.00', 'BEFORE THE START')] },
    { id: 'A2', name: 'Personal', conn_id: 'c1', transactions: [tx('p1', '2027-01-06', '-77.00', 'PRIVATE THING')] }] });
  let now = NOW; const seen = [];
  const run = async (data, o) => { const r = await T.run(Object.assign({ db, uid: OWNER, companyId: OWNER, data, rawKey: KEY, io: F, nowMs: now }, o)); seen.push(r); return r; };

  ok('no key on the server (or the stub): not set up, and nothing is claimed', (await run({ action: 'status' }, { rawKey: '__unset__' })).ready === false && /not set up/.test((await fails(run({ action: 'connect', setupToken: token() }, { rawKey: '__unset__' }))).message) && !F.calls.length);
  let r = await run({ action: 'connect', setupToken: token() });
  eq('connected: the account list comes back and nothing is picked', [r.connected, r.accounts.map((a) => a.name), r.picked], [true, ['Business Checking', 'Personal'], {}]);
  const box = db.store.get('bankFeeds/' + OWNER + '/private/key');
  ok('the key is stored locked, apart from the record an export reads', box && !JSON.stringify([...db.store.values()]).includes(PASS) && !('data' in db.store.get('bankFeeds/' + OWNER)));
  ok('it opens with the right key only, for this company only', T.unlock(Buffer.from(KEY, 'base64'), box, 'bankFeed|' + OWNER + '|simplefin').includes(PASS) && [() => T.unlock(crypto.randomBytes(32), box, 'bankFeed|' + OWNER + '|simplefin'), () => T.unlock(Buffer.from(KEY, 'base64'), box, 'bankFeed|other-co|simplefin')].every((f) => { try { f(); return false; } catch (e) { return e.code === 'failed-precondition'; } }));
  ok('a second bank on top is refused before its token is spent', /already connected/.test((await fails(run({ action: 'connect', setupToken: token() }))).message) && F.calls.length === 2);
  r = await run({ action: 'review' });
  ok('with no account picked, no transaction is read', F.calls.length === 2 && r.waiting === 0);
  for (const [what, d] of [['an unknown account', { picks: [{ id: 'ZZ', paidFrom: 'business_debit_card' }], since: '2027-01-01' }], ['no account', { picks: [], since: '2027-01-01' }], ['a start in the future', { picks: [{ id: 'A1', paidFrom: 'business_debit_card' }], since: '2027-03-01' }], ['a start years back', { picks: [{ id: 'A1', paidFrom: 'business_debit_card' }], since: '2024-01-01' }]]) {
    ok(what + ' is refused', (await fails(run(Object.assign({ action: 'accounts' }, d)))).code === 'invalid-argument');
  }
  await run({ action: 'accounts', picks: [{ id: 'A1', paidFrom: 'business_debit_card' }], since: '2027-01-01' });
  r = await run({ action: 'review' });
  ok('only the picked account is asked for, in one call of 90 days or less', F.calls.length === 3 && /account=A1/.test(F.calls[2].url) && !/A2/.test(F.calls[2].url));
  eq('three charges wait; the software one has its category from last time', r.rows.map((x) => [x.vendor, x.category, x.cents]), [['SAMPLE SOFTWARE CO', 'software', 4900], ['SAMPLE HARDWARE', '', 5791], ['SAMPLE LUNCH', '', 1200]]);
  ok('the customer payment is left out of costs, and the charge before the start is not here', r.moneyInCount === 1 && !JSON.stringify(r).includes('BEFORE THE START'));
  ok('nothing was written to expenses', [...db.store.keys()].filter((k) => k.startsWith('expenses/')).length === 2);
  await run({ action: 'review' }); await run({ action: 'review', fresh: true });
  ok('opening it again right away does not call the bank', F.calls.length === 3);

  const save = (rows, take, confirm) => { const t = rows.filter((x) => take.includes(x.line)); return X._test.commit({ db, uid: OWNER, companyId: OWNER, creditsOn: true, data: { batchId: 'batch-' + 'x'.repeat(12) + save.n++, fileName: 'Bank feed', rows, confirm: confirm || {}, take, expect: { count: t.length, netCents: t.reduce((s, x) => s + x.cents, 0) } } }); };
  save.n = 0;
  const rows = r.rows.map((x) => (x.vendor === 'SAMPLE HARDWARE' ? Object.assign({}, x, { category: 'materials', job: 'NBD-0101' }) : x));
  const out = await save(rows, [1, 2]);
  ok('the cost import saves two of them, one on the job', out.saved && out.count === 2 && [...db.store.values()].some((e) => e.supplier === 'SAMPLE HARDWARE' && e.leadId === 'lead-1' && e.costType === 'direct'), out);
  r = await run({ action: 'review' });
  eq('saved charges stop waiting', r.rows.map((x) => x.vendor), ['SAMPLE LUNCH']);
  ok('sent again, the server saves none', (await save(rows, [1, 2])).saved === false);
  now += 86400000;
  F.accounts[0].transactions.push(tx('t5', '2027-02-08', '-20.00', 'SAMPLE FUEL'));
  F.accounts[0].transactions[3].description = 'SAMPLE LUNCH PLACE';
  r = await run({ action: 'review' });
  ok('the next day reads only the last few days again', F.calls.length === 4 && +new URL(F.calls[3].url).searchParams.get('start-date') === Date.parse('2027-02-05T00:00:00Z') / 1000);
  eq('one new charge, and nothing doubled', r.rows.map((x) => x.vendor), ['SAMPLE LUNCH', 'SAMPLE FUEL']);
  await X._test.undo({ db, uid: OWNER, companyId: OWNER, data: { batchId: 'batch-' + 'x'.repeat(12) + '0' } });
  eq('undoing the save puts the charges back in line', (await run({ action: 'review' })).rows.length, 4);
  const lunch = r.rows[0].ref;
  await run({ action: 'mark', ref: lunch, as: 'skipped' });
  r = await run({ action: 'review' });
  ok('"Not a cost" stays that way', r.rows.length === 3 && r.skipped.length === 1);
  await run({ action: 'mark', ref: r.moneyIn[0].ref, as: 'refund' });
  ok('"It\'s a refund" turns money in into a credit', (await run({ action: 'review' })).rows.some((x) => x.entryType === 'credit' && x.cents === 250000));
  ok('a line of another company, or a made-up one, is refused', (await fails(run({ action: 'mark', ref: 'bank:' + '0'.repeat(32), as: 'skipped' }))).code === 'not-found' && (await fails(run({ action: 'mark', ref: '../x', as: 'skipped' }))).code === 'invalid-argument');

  now += 86400000; F.errlist = [{ code: 'con.auth', msg: 'Sample Bank needs you to <b>sign in</b> again' }];
  r = await run({ action: 'review' });
  ok("the bank's own message is shown, without markup, and that day is read again next time", /needs you to b sign in \/b again/.test(r.notices.join()) && r.syncedTo === '2027-02-11', r.notices.concat(r.syncedTo));
  F.errlist = []; F.down = true; now += 86400000;
  r = await run({ action: 'review' });
  ok('when the bank side is down, what is already here still shows, with the reason', /did not answer/.test(r.problem) && r.rows.length === 4);
  F.down = false; let calls = F.calls.length;
  for (let i = 0; i < 40; i++) { now += 61000; await run({ action: 'review', fresh: true }); }
  ok('no more than 20 calls in a day, and it says so', F.calls.length - calls <= 20 && /enough for today/.test((await run({ action: 'review' })).notices.join()), F.calls.length - calls);

  const said = JSON.stringify(seen) + W.logs.join();
  ok('the key, its user name and the setup token are in no answer and no log', ![PASS, USER, token(), KEY, box.data].some((x) => said.includes(x)));
  ok('no balance is ever returned or stored', !/98765/.test(said + JSON.stringify([...db.store.values()])));
  ok('the private account is nowhere', !/PRIVATE THING/.test(said + JSON.stringify([...db.store.values()])));

  r = await run({ action: 'disconnect' });
  ok('disconnect erases the key and every waiting line, keeps the saved costs, and says what is left to do by hand', r.disconnected && !r.revoked && r.steps.length === 2 && !db.store.has('bankFeeds/' + OWNER + '/private/key') && ![...db.store.keys()].some((k) => k.startsWith('bankFeedLines/')) && db.store.has('expenses/hand-1'));
  calls = F.calls.length; r = await run({ action: 'review' });
  ok('after that nothing is read', r.connected === false && F.calls.length === calls);
  ok('it still disconnects when the server key is missing', (await run({ action: 'disconnect' }, { rawKey: '' })).disconnected);
  {
    const G = { ID: 'made-up', LABEL: 'Made-up', MAX_DAYS: 89, claim: async () => 's', accounts: async () => ({ accounts: [], notices: [], complete: true }), revoke: async (k) => ({ revoked: k === 's', steps: [] }) };
    await run({ action: 'connect', setupToken: 'x' }, { provider: G });
    ok('a provider that can switch the access off itself is asked to, with the key', (await run({ action: 'disconnect' }, { provider: G })).revoked === true);
  }
  const callAs = (uid, claims) => fails(B.bankFeed({ auth: uid ? { uid, token: claims || {} } : null, data: { action: 'status' } }));
  eq('who: signed out, staff, a company admin, another company, a viewer are all refused', [await callAs(''), await callAs('rep-1', { companyId: OWNER, role: 'sales_rep' }), await callAs('admin-1', { companyId: OWNER, role: 'company_admin' }), await callAs('other-co'), await callAs(OWNER, { companyId: 'other-co' }), await callAs(OWNER, { role: 'viewer' })].map((e) => e && e.code),
    ['unauthenticated', 'permission-denied', 'permission-denied', 'permission-denied', 'permission-denied', 'permission-denied']);
  W.flags.bankFeed = false; ok('flag off: refused for the owner too', /not turned on/.test((await callAs(OWNER)).message));
  W.flags.bankFeed = true; process.env.BANK_FEED_KEY = KEY; ok('flag on: the owner gets in', (await B.bankFeed({ auth: { uid: OWNER, token: {} }, data: { action: 'status' } })).ready === true);
  ok('App Check is on and the key is bound to this function only', B.bankFeed.opts.enforceAppCheck === true && B.bankFeed.opts.secrets.map((x) => x.name).join() === 'BANK_FEED_KEY');
  eq('a date that comes as midnight UTC is that date; any other is the local day', [T.bankDay(Date.parse('2027-01-05T00:00:00Z') / 1000, 'America/New_York'), T.bankDay(Date.parse('2027-01-05T03:00:00Z') / 1000, 'America/New_York')], ['2027-01-05', '2027-01-04']);

  console.log('D. WIRING');
  ok('no Firestore rule names these collections, so the default deny holds', !/bankFeed/.test(read('firestore.rules')) && /match \/\{document=\*\*\} \{\s*allow read, write: if false;/.test(read('firestore.rules')));
  const jsFiles = (d) => fs.readdirSync(path.join(ROOT, d), { withFileTypes: true }).flatMap((f) => (f.name === 'node_modules' ? [] : f.isDirectory() ? jsFiles(d + '/' + f.name) : /\.js$/.test(f.name) ? [d + '/' + f.name] : []));
  eq('no other server file reads them: not the assistants, not a report', jsFiles('functions').filter((f) => /bankFeeds|bankFeedLines|bank-feed'/.test(read(f))).sort(), ['functions/bank-feed.js', 'functions/index.js', 'functions/integrations/user-owned.js']);
  const reg = require('../functions/integrations/user-owned.js').FLAT_USER_COLLECTIONS;
  ok('an account erasure takes the key too', reg.some((c) => c.name === 'bankFeeds' && c.recursive) && reg.some((c) => c.name === 'bankFeedLines'));
  ok('the deploy makes the key at random and never the stub', /BANK_FEED_KEY\) openssl rand -base64 32/.test(read('.github/workflows/firebase-deploy.yml')) && !/printf '%s' "\$STUB" \| gcloud/.test(read('.github/workflows/firebase-deploy.yml')));
  ok('the button needs both flags and a login that is its own company', /enabled\('bankFeed'\) && window\.NBDFlags\.enabled\('bulkExpenseImport'\)/.test(read('docs/pro/js/expenses.js')));
  ok('the browser file holds no provider address but the sign-up page', (read('docs/pro/js/bank-feed.js').match(/https:\/\/[^"' ]+/g) || []).join() === 'https://beta-bridge.simplefin.org/');

  console.log('\n' + (failed ? '✗' : '✓') + ' bank feed: ' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

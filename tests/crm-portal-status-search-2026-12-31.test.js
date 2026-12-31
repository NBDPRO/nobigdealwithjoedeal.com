/**
 * NBD Pro beside the customer's page (Dec 31 portal test, items 5, 12, 13):
 * an estimate's status word, the message thread while it loads, and finding a
 * customer by number.
 *
 * Run: node tests/crm-portal-status-search-2026-12-31.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const JS = path.join(__dirname, '..', 'docs/pro/js');
const read = (f) => fs.readFileSync(path.join(JS, f), 'utf8');
let pass = 0, fail = 0;
const ok = (n, c, d) => { if (c) { pass++; console.log('  ✓ ' + n); } else { fail++; console.log('  ✗ ' + n + (d === undefined ? '' : ' — ' + JSON.stringify(d))); } };

console.log('Estimate status');
const L = require(path.join(JS, 'customer-estimate-log.js'));
const word = (e) => L.statusWord && L.statusWord(e);
for (const [n, e, w] of [
  ['a new one', {}, 'Draft'], ['shared', { sharedWithHomeowner: true, status: 'Draft' }, 'Shared'], ['emailed out', { sentAt: 1 }, 'Shared'],
  ['out for signature', { signatureStatus: 'sent', status: 'Draft' }, 'Out for signature'], ['opened, not signed', { signatureStatus: 'viewed' }, 'Out for signature'],
  ['signed by e-sign', { signatureStatus: 'signed', status: 'Draft' }, 'Signed'], ['signed on a contract', { signedPrice: { totalCents: 660000 }, status: 'Sent' }, 'Signed'],
  ['sharing stopped', { sharedWithHomeowner: true, customerHidden: true }, 'Draft'], ['the rep’s own word', { status: 'Approved', sharedWithHomeowner: true }, 'Approved'],
  ['the rep said no', { status: 'Rejected', signatureStatus: 'signed' }, 'Rejected'], ['they declined', { signatureStatus: 'declined' }, 'Declined'],
]) ok(n + ': ' + w, word(e) === w, word(e));
ok('the list line says it', L.metaLine({ status: 'Draft', signatureStatus: 'signed' }) === 'Signed' && L.metaLine({ sharedWithHomeowner: true }) === 'Shared' && L.metaLine({}) === '');

console.log('Customer number search');
const leads = [
  { id: 'a', firstName: 'Zed', lastName: 'Test', customerId: 'NBD-0427', address: '1 Oak St', phone: '5135550100' },
  { id: 'b', firstName: 'Ann', lastName: 'Other', customerId: 'NBD-0133', address: '427 Elm St', phone: '5134270000', email: 'nbd@example.com' },
  { id: 'c', firstName: 'Bob', lastName: 'Third', customerId: 'NBD-0428', address: '9 Pine', phone: '5135550199', notes: 'nbd job' },
];
const src = read('command-palette.js');
const at = src.indexOf('  function _score('), end = src.indexOf('  // Stage-role → chip color', at);
ok('the palette’s search is where this test looks', at > 0 && end > at);
const run = (q, search) => {
  const window = search ? { NBDLeadSearch: { search } } : {};
  return vm.runInNewContext('(function(){ const RESULTS_LIMIT = 12; const _leadPool = () => []; const _leadToAction = (l) => l.id;\n'
    + src.slice(at, src.indexOf('  // ─── Result building', at)) + src.slice(src.indexOf('  function _buildLeadResults(', at), end).replace(/function _leadToAction[\s\S]*$/, '')
    + '\nreturn _buildLeadResults(' + JSON.stringify(q) + ', leads); })()', { window, leads });
};
ok('"NBD-0427" finds that customer and nobody else', run('NBD-0427').join() === 'a', run('NBD-0427'));
ok('...also when the typo-tolerant search offers others', run('nbd-0427', (q, l) => [{ lead: l[2] }, { lead: l[1] }, { lead: l[0] }]).join() === 'a');
ok('"0427" and "nbd0427" put them first', run('0427')[0] === 'a' && run('nbd0427')[0] === 'a', [run('0427'), run('nbd0427')]);
ok('an address number still finds the address', run('427 Elm').join() === 'b', run('427 Elm'));
ok('a phone still finds the phone', run('(513) 427').join() === 'b', run('(513) 427'));
ok('the typo-tolerant index holds the number', /NBD-0427/.test(require(path.join(JS, 'lead-search.js'))._docOf(leads[0]).contact));

console.log('Message thread');
(async () => {
  const el = (t) => ({ textContent: t || '', style: {}, children: [], querySelectorAll() { return []; }, appendChild(c) { this.children.push(c); }, addEventListener() {}, removeEventListener() {}, set innerHTML(v) { this._h = v; }, get innerHTML() { return this._h || ''; } });
  const NONE = 'No messages yet. The homeowner can message you from their portal link.';
  let els, cb, optsSeen, dataOpts;
  const code = read('customer-realtime.module.js').replace(/^\s*import[^;]*;\s*$/gm, '').replace(/\bexport\s+(?=function|async|const)/g, '');
  const ctx = {
    console, window: {}, navigator: { onLine: true }, setTimeout, Date, Promise, String, Array, Number, isNaN,
    document: { getElementById: (id) => els[id] || null, createElement: () => el() },
    collection: () => 1, query: () => 1, orderBy: () => 1, limit: () => 1, getFunctions: () => 1, httpsCallable: () => 1,
    onSnapshot: (q, ...a) => { optsSeen = typeof a[0] === 'function' ? null : a.shift(); cb = a[0]; return () => {}; },
  };
  vm.createContext(ctx);
  vm.runInContext(code + '\nthis.mount = mountMessages;', ctx);
  const snap = (rows, fromCache) => ({ metadata: { fromCache }, forEach: (f) => rows.forEach((x, i) => f({ id: String(i), data: (o) => { dataOpts = o; return x; } })) });
  const fresh = () => { els = { repMsgThread: el(), repMsgEmpty: el(NONE) }; };
  const says = () => els.repMsgEmpty.textContent;
  fresh(); ctx.mount({ leadId: 'L', db: {} });
  ok('before any answer it says it is loading', says() === 'Loading messages…', says());
  cb(snap([], true));
  ok('nothing on this device yet is not "none"', says() === 'Loading messages…', says());
  cb(snap([], false));
  ok('the server says none: "No messages yet"', says() === NONE, says());
  ok('it hears when the server answers', !!optsSeen && optsSeen.includeMetadataChanges === true);
  const stuck = els; ctx.mount({ leadId: 'L2', db: {} });
  ctx.mount({ leadId: 'L3', db: {} }); cb(snap([], false));
  ok('opening another customer while one loads keeps the right words', stuck.repMsgEmpty.textContent === NONE, stuck.repMsgEmpty.textContent);
  cb(snap([{ text: 'Hi', source: 'rep', createdAt: { toDate: () => new Date(), toMillis: () => 1 } }], true));
  ok('a message shows as soon as it is here, asked for with its time', els.repMsgEmpty.style.display === 'none' && els.repMsgThread.children.length === 1 && dataOpts && dataOpts.serverTimestamps === 'estimate', dataOpts);
  fresh(); ctx.navigator.onLine = false; ctx.mount({ leadId: 'L', db: {} }); cb(snap([], true));
  ok('with no signal it does not load for ever', says() === NONE, says());

  console.log('\n  ' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();

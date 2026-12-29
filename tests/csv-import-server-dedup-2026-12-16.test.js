/**
 * csv-import-server-dedup-2026-12-16.test.js: the CSV importer does what the
 * server's duplicate check says; the local check is only the offline fallback.
 *
 * Bug (bug sweep 2026-12-16, lead-intake-import INV-4). runImport asks the
 * server about the whole file (customer-match-client.js -> checkCustomerMatch,
 * rule in functions/customer-match-logic.js) and then ALSO ran the local
 * LeadDedup.findDuplicates on every row. The local check keys on the text
 * before the first comma, so:
 *   - "123 Main St, Lebanon, OH 45036" and "123 Main St, Mason, OH 45040" are
 *     the same key and score HIGH, although the server sees two different
 *     ZIPs and says "create". The row was skipped as a duplicate.
 *   - "123 Main St" (no town in the file) against "123 Main St, Mason, OH
 *     45040" is a different person at best a "maybe": the server says "review"
 *     (import it flagged, Find duplicates shows it). The local HIGH skipped it.
 * The importer maps ONE address column, so same-street collisions are common,
 * and the only trace was a count on the done screen. A real new customer was
 * dropped without a word.
 *
 * Now: a row the server answered is decided by the server (attach = skipped,
 * review = imported flagged, create = imported). The local check runs only
 * for a row the server did not answer (offline, App Check, an old deploy).
 *
 * Repair (2026-12-16, reviewer): two more cases the first cut broke.
 *   - A customer listed 3+ times in one file (one row per job), or an
 *     already-in-the-book customer listed 2+ times, was imported again: the
 *     server pushed every probe into the "rows above" list, including a row it
 *     had just answered 'attach' (not imported), so a later repeat matched two
 *     strong candidates and came back 'review'. (Superseded by Repair 3: the
 *     'attach' row stays a candidate, as an alias of the customer it repeats.)
 *   - checkMany sends 300 rows per call and the server only sees the book plus
 *     the rows of its own call, so a repeat of a row in an earlier batch came
 *     back 'create'.
 *
 * Repair 2 (2026-12-16, second review): the first fix for the batch edge was a
 * local backstop that skipped a repeat of an earlier batch's row on the same
 * PHONE only. A repeat by email, or by name + the same address with no phone,
 * was still imported, and the same-address one was a regression against the
 * old local 'Same address' veto. Now the importer asks the server one 300-row
 * slice at a time, just before that slice is saved: the earlier slices are
 * already in the book (loadTenantLeads is a live read), so every signal the
 * server rule uses works across the batch edge, at any row count. The backstop
 * is gone.
 *
 * Repair 3 (2026-12-16, third review): dropping the 'attach' row from the rows
 * above (Repair 1) let a duplicate through when only that skipped row matched
 * it: "Robert Smith, phone" / "Robert Smith, same phone + email" (attach,
 * skipped) / "Bob Smith, that email" (matches only the skipped row) imported
 * Robert AND Bob, and the same chain with the first row already in the book
 * imported the third row as a new customer. Now an 'attach' row stays in the
 * list as an alias of the customer it repeats ('__rowN' -> that customer), and
 * strong matches that resolve to one customer are one match: a third listing
 * is 'attach', a chain through a skipped row is 'attach'. Strong matches that
 * resolve to two customers are still 'review'.
 * Only a chain inside one call is closed (it is the server's own list of rows
 * above). A chain that crosses a 300-row slice edge through a skipped row
 * still imports: the skipped row was never saved, so the next slice never
 * sees the phone or email it carried. Accepted: it needs a repeat that is
 * 300+ rows from the row it repeats AND a signal only the skipped row holds.
 *
 * Repair 4 (2026-12-16, fourth review): a book that already holds a duplicate
 * pair (two customers with the same phone, not yet merged in Find duplicates)
 * makes the server answer 'review, several-strong' for a row that matches both
 * ("never guess which"), and the importer imported that row flagged: one more
 * copy per listing of a customer who is certainly in the CRM, a regression
 * against the old local 'Same phone number' / 'Same address' veto. Now a
 * 'review' whose reasons carry 'several-strong' is skipped like an 'attach'
 * (counted on the done screen). The handler still answers review /
 * several-strong (its other callers need the question); only this importer
 * reads it as "already a customer". A 'review' that is only "possible" (Dan
 * above) is still imported flagged. The local ZIP read (offline only) also
 * looks only after the first comma, so a 5-digit house number is never taken
 * for a ZIP (12345 Reading Rd, ZIP on one side only: skipped, as before).
 *
 * Offline fallback (the server could not be asked for a slice: callable down,
 * App Check, rate limit, an old deploy): the local LeadDedup check decides, as
 * before, with one change: a 'Same address' match whose two ZIPs differ is
 * another house and the row is imported. Residue, accepted (same as before this
 * branch): when either address has no ZIP ("Dan Perez, 123 Main St", no town),
 * the local rule cannot tell the houses apart and skips the row as 'Same
 * address' (counted on the done screen), where the server would import it
 * flagged for review. Also with the server up: a same-surname, same number +
 * street row in another town with no ZIP in the file is skipped, because the
 * server rule ignores the city (the rule Jo approved).
 *
 * Everything below runs the real files: data-import.js (driven through its
 * own upload -> mapping -> Import UI), lead-dedup.js, customer-match-client.js
 * and the real checkCustomerMatch handler over customer-match-logic.js. Only
 * Firestore and the HTTPS call are stubbed. Synthetic people only.
 *
 * Run: node tests/csv-import-server-dedup-2026-12-16.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const IMPORT_SRC = read('docs/pro/js/data-import.js');
const DEDUP_SRC = read('docs/pro/js/lead-dedup.js');
const CLIENT_SRC = read('docs/pro/js/customer-match-client.js');
const F = require('../functions/customer-match-fns');

let passed = 0, failed = 0;
const fails = [];
function ok(name, cond, why) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (why ? '\n      ' + why : '')); }
}
const settle = async (n) => { for (let i = 0; i < (n || 12); i++) await new Promise((r) => setImmediate(r)); };

// ── Minimal fake DOM (the same idiom as tests/unloaded-cache-gates.test.js) ──
function fakeEl(tag) {
  const el = {
    tagName: String(tag || 'div').toUpperCase(), id: '', style: {}, dataset: {},
    children: [], parentNode: null, removed: false, disabled: false, textContent: '',
    _q: Object.create(null), _h: Object.create(null), _html: '',
    get innerHTML() { return this._html; },
    set innerHTML(v) { this._html = String(v); this._q = Object.create(null); },
    addEventListener(t, f) { (this._h[t] = this._h[t] || []).push(f); },
    removeEventListener() {},
    fire(t, ev) { (this._h[t] || []).forEach((f) => f(Object.assign({ target: el, preventDefault() {}, stopPropagation() {} }, ev || {}))); },
    querySelector(sel) { return this._q[sel] || (this._q[sel] = fakeEl('q')); },
    querySelectorAll() { return []; },
    appendChild(c) { c.parentNode = this; this.children.push(c); return c; },
    insertBefore(c) { c.parentNode = this; this.children.push(c); return c; },
    remove() { this.removed = true; },
    setAttribute(k, v) { this['attr:' + k] = String(v); },
    getAttribute(k) { return this['attr:' + k] == null ? null : this['attr:' + k]; },
    closest() { return null; },
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
  };
  return el;
}
function fakeDocument() {
  return {
    readyState: 'complete',
    body: fakeEl('body'), head: fakeEl('head'), documentElement: fakeEl('html'),
    getElementById() { return null; }, createElement(t) { return fakeEl(t); },
    querySelector() { return null; }, querySelectorAll() { return []; },
    addEventListener() {}, removeEventListener() {},
  };
}

// The tenant's book. One customer: Alice, on 123 Main St in Mason (ZIP 45040).
const BOOK = [
  { id: 'a', firstName: 'Alice', lastName: 'Nguyen', phone: '5135550101', address: '123 Main St, Mason, OH 45040' },
];

// serverMode: 'real' = the real checkCustomerMatch handler behind the real
// client; 'down' = the callable fails (the client returns null);
// 'down-second' = the first call is answered and every later one fails;
// 'absent' = customer-match-client.js never loaded. `book` is the tenant's
// customers (default BOOK).
function loadImporter(serverMode, book) {
  const bookRows = book || BOOK;
  const calls = { addDoc: [], toast: [], handler: 0, batches: [] };
  const doc = fakeDocument();
  const win = {
    document: doc, console: { log() {}, warn() {}, error() {}, info() {}, debug() {} },
    setTimeout, clearTimeout, setInterval() { return 0; }, clearInterval() {},
    addEventListener() {}, removeEventListener() {}, dispatchEvent() { return true; },
    CustomEvent: function CustomEvent(type, init) { this.type = type; this.detail = init && init.detail; },
    localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    sessionStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    navigator: {}, location: { hash: '', pathname: '/pro/dashboard.html', search: '' },
    Date, Math, JSON, Promise, Array, Object, String, Number, Error,
  };
  win.window = win; win.self = win; win.globalThis = win;
  const ctx = vm.createContext(win);
  vm.runInContext(DEDUP_SRC, ctx, { filename: 'lead-dedup.js' });
  if (serverMode !== 'absent') {
    win._functions = { name: 'functions' };
    win._httpsCallable = (_fns, name) => async (payload) => {
      if (name !== 'checkCustomerMatch') throw new Error('unexpected callable ' + name);
      if (serverMode === 'down') throw Object.assign(new Error('offline'), { code: 'unavailable' });
      // 'down-second': the first call is answered, every later one fails.
      if (serverMode === 'down-second' && calls.handler >= 1) throw Object.assign(new Error('offline'), { code: 'unavailable' });
      calls.handler++;
      calls.batches.push((payload.probes || []).length);
      // loadTenantLeads is a live Firestore read: the book plus every row the
      // importer has saved so far (addDoc below keeps them in calls.addDoc).
      const deps = {
        db: {},
        loadTenantLeads: async () => bookRows.map((l) => Object.assign({}, l))
          .concat(calls.addDoc.map((d, k) => Object.assign({ id: 'new-' + (k + 1) }, d))),
        recordDecision: async () => {},
      };
      const data = await F.handleCheckCustomerMatch({ auth: { uid: 'co-1', token: { companyId: 'co-1' } }, data: payload }, deps);
      return { data };
    };
    vm.runInContext(CLIENT_SRC, ctx, { filename: 'customer-match-client.js' });
  }
  vm.runInContext(IMPORT_SRC, ctx, { filename: 'data-import.js' });
  win._leads = bookRows.map((l) => Object.assign({}, l));
  win._leadsLoaded = true;
  win._user = { uid: 'owner-1' };
  win._userClaims = { companyId: 'co-1' };
  win.db = {};
  win.collection = (_db, name) => ({ name });
  win.serverTimestamp = () => 'ts';
  win.addDoc = async (_col, data) => { calls.addDoc.push(data); return { id: 'new-' + calls.addDoc.length }; };
  win.showToast = (m, t) => calls.toast.push({ m: String(m), t });
  win.loadLeads = async () => {};
  return { win, doc, calls };
}

// Walk the real UI: open -> pick file -> click Import. Returns the done screen.
async function importCsv(h, csv) {
  h.win.openLeadImport();
  const modal = h.doc.body.children[0];
  const body = modal.querySelector('#nbd-import-body');
  const input = body.querySelector('#nbd-import-file');
  input.files = [{ size: csv.length, text: async () => csv }];
  input.fire('change');
  await settle();
  body.querySelector('#nbd-import-go').fire('click');
  await settle(40);
  return body.innerHTML;
}
const names = (h) => h.calls.addDoc.map((d) => d.firstName);
const byName = (h, n) => h.calls.addDoc.find((d) => d.firstName === n);
const skippedOn = (html) => { const m = /Skipped as duplicates<\/span>\s*<strong[^>]*>(\d+)</.exec(html); return m ? Number(m[1]) : 0; };

const HEAD = 'First Name,Last Name,Phone,Address\n';
const ROW = {
  bob:   'Bob,Ortiz,513-555-0222,"123 Main St, Lebanon, OH 45036"\n',  // same number + street, other town and ZIP
  dan:   'Dan,Perez,513-555-0444,"123 Main St"\n',                      // same number + street, no town in the file
  carol: 'Carol,Ruiz,513-555-0333,"9 Elm Ct, Mason, OH 45040"\n',       // a new street
  alice: 'Alice,Nguyen,513-555-0101,"123 Main St, Mason, OH 45040"\n',  // the customer already in the book
};

(async () => {

console.log('SERVER ANSWERED: the server decides each row');
{
  const h = loadImporter('real');
  const html = await importCsv(h, HEAD + ROW.bob + ROW.dan + ROW.carol + ROW.alice + ROW.carol);
  ok('control: the real checkCustomerMatch handler was asked (one call for the whole file)', h.calls.handler === 1, 'handler calls: ' + h.calls.handler);
  ok('same house number + street in a different town and ZIP is a different customer: imported',
    names(h).indexOf('Bob') !== -1, 'imported: ' + names(h).join(', '));
  ok('same street with no town in the file is a "maybe": imported, not dropped',
    names(h).indexOf('Dan') !== -1, 'imported: ' + names(h).join(', '));
  const dan = byName(h, 'Dan');
  ok('...and flagged for review (dupReview pending, pointing at the customer it resembles)',
    !!dan && !!dan.dupReview && dan.dupReview.status === 'pending' && dan.dupReview.source === 'csv-import'
      && JSON.stringify(dan.dupReview.candidateIds) === '["a"]', dan && JSON.stringify(dan.dupReview));
  ok('a different-ZIP row is a plain create: no review flag', !!byName(h, 'Bob') && !byName(h, 'Bob').dupReview);
  ok('a new street is imported', names(h).indexOf('Carol') !== -1);
  ok('the same person already in the book (server: attach) is still skipped',
    names(h).filter((n) => n === 'Alice').length === 0, 'imported: ' + names(h).join(', '));
  ok('a customer listed twice in one file is imported once (the server saw the first row)',
    names(h).filter((n) => n === 'Carol').length === 1, 'imported: ' + names(h).join(', '));
  ok('exactly Bob, Dan and Carol landed', names(h).join() === 'Bob,Dan,Carol', 'imported: ' + names(h).join(', '));
  ok('the done screen counts the two true duplicates (Alice, and Carol the second time)', skippedOn(html) === 2, 'skipped count: ' + skippedOn(html));
}

console.log('SERVER NOT ANSWERED: the local check still skips a plain duplicate');
for (const mode of ['down', 'absent']) {
  const h = loadImporter(mode);
  const html = await importCsv(h, HEAD + ROW.carol + ROW.alice + ROW.carol);
  const label = mode === 'down' ? 'callable fails' : 'client not loaded';
  ok('(' + label + ') the same person already in the book is skipped by the local check',
    names(h).indexOf('Alice') === -1, 'imported: ' + names(h).join(', '));
  ok('(' + label + ') a customer listed twice in one file is imported once',
    names(h).filter((n) => n === 'Carol').length === 1, 'imported: ' + names(h).join(', '));
  ok('(' + label + ') the new customer is imported and the two duplicates are counted',
    names(h).join() === 'Carol' && skippedOn(html) === 2, 'imported: ' + names(h).join(', ') + '; skipped: ' + skippedOn(html));
}

console.log('SERVER NOT ANSWERED: the local check does not skip the same street in another ZIP');
for (const mode of ['down', 'absent']) {
  const h = loadImporter(mode);
  const html = await importCsv(h, HEAD + ROW.bob + ROW.carol + ROW.alice);
  const label = mode === 'down' ? 'callable fails' : 'client not loaded';
  ok('(' + label + ') same house number + street, other town and ZIP, is a different customer: imported',
    names(h).indexOf('Bob') !== -1, 'imported: ' + names(h).join(', '));
  ok('(' + label + ') the same person already in the book (same address, same ZIP) is still skipped; the new street is imported',
    names(h).join() === 'Bob,Carol' && skippedOn(html) === 1, 'imported: ' + names(h).join(', ') + '; skipped: ' + skippedOn(html));
}

console.log('REPEATS IN ONE FILE: a third listing of one customer is a repeat, not "several strong"');
{
  const rows = (n, r) => new Array(n + 1).join(r);
  const h3 = loadImporter('real');
  const html3 = await importCsv(h3, HEAD + rows(3, ROW.carol));
  ok('a new customer listed three times is imported once and the two repeats are counted',
    names(h3).join() === 'Carol' && skippedOn(html3) === 2, 'imported: ' + names(h3).join(', ') + '; skipped: ' + skippedOn(html3));
  ok('...and the one that landed carries no review flag', !!byName(h3, 'Carol') && !byName(h3, 'Carol').dupReview);

  const h5 = loadImporter('real');
  const html5 = await importCsv(h5, HEAD + rows(5, ROW.carol));
  ok('listed five times: still one import, four skipped', names(h5).join() === 'Carol' && skippedOn(html5) === 4,
    'imported: ' + names(h5).join(', ') + '; skipped: ' + skippedOn(html5));

  const h2 = loadImporter('real');
  const html2 = await importCsv(h2, HEAD + rows(2, ROW.alice));
  ok('a customer already in the book, listed twice: nothing imported, both skipped',
    names(h2).length === 0 && skippedOn(html2) === 2, 'imported: ' + names(h2).join(', ') + '; skipped: ' + skippedOn(html2));

  const hb = loadImporter('real');
  const htmlb = await importCsv(hb, HEAD + rows(3, ROW.alice));
  ok('a customer already in the book, listed three times: nothing imported, all three skipped',
    names(hb).length === 0 && skippedOn(htmlb) === 3, 'imported: ' + names(hb).join(', ') + '; skipped: ' + skippedOn(htmlb));

  // The handler itself: the three answers for Carol x3 are create, attach, attach.
  const probe = { firstName: 'Carol', lastName: 'Ruiz', phone: '513-555-0333', address: '9 Elm Ct, Mason, OH 45040' };
  const deps = { db: {}, loadTenantLeads: async () => BOOK.map((l) => Object.assign({}, l)), recordDecision: async () => {} };
  const out = await F.handleCheckCustomerMatch({ auth: { uid: 'co-1', token: { companyId: 'co-1' } }, data: { probes: [probe, probe, probe], dryRun: true } }, deps);
  ok('handler: a row listed three times answers create, attach, attach',
    out.results.map((r) => r.decision).join() === 'create,attach,attach', out.results.map((r) => r.decision).join());
  ok('handler: the third row attaches to the first (not "several strong")',
    out.results[2].reasons.indexOf('several-strong') === -1 && out.results[2].candidateIds.join() === '__row0',
    JSON.stringify(out.results[2]));
}

console.log('A CHAIN THROUGH A SKIPPED ROW: the repeat of a skipped row is the same customer too');
{
  const HEAD5 = 'First Name,Last Name,Phone,Email,Address\n';
  const call = (probes, book) => F.handleCheckCustomerMatch(
    { auth: { uid: 'co-1', token: { companyId: 'co-1' } }, data: { probes, dryRun: true } },
    { db: {}, loadTenantLeads: async () => (book || BOOK).map((l) => Object.assign({}, l)), recordDecision: async () => {} });
  const decisions = (out) => out.results.map((r) => r.decision).join();

  // One new customer in three rows: the phone; the phone + an email (a repeat,
  // skipped); the email under another first name (a repeat of the row above).
  const robert = { firstName: 'Robert', lastName: 'Smith', phone: '513-555-7001' };
  const robertMail = { firstName: 'Robert', lastName: 'Smith', phone: '513-555-7001', email: 'rsmith@mail.test' };
  const bob = { firstName: 'Bob', lastName: 'Smith', email: 'rsmith@mail.test' };
  const out = await call([robert, robertMail, bob]);
  ok('handler: phone / phone + email / email only answers create, attach, attach',
    decisions(out) === 'create,attach,attach', decisions(out));
  ok('handler: the email-only row points at the first row (the one that would be saved), not at the skipped one',
    out.results[2].candidateIds.join() === '__row0' && out.results[2].leadId === '__row0', JSON.stringify(out.results[2]));

  // The same chain when the first row is already in the book.
  const alice = { firstName: 'Alice', lastName: 'Nguyen', phone: '513-555-0101', email: 'alice@mail.test' };
  const ally = { firstName: 'Ally', lastName: 'Nguyen', email: 'alice@mail.test' };
  const outBook = await call([alice, ally]);
  ok('handler: a book customer, then the same person with a new email, then that email under another first name: attach, attach',
    decisions(outBook) === 'attach,attach' && outBook.results[1].candidateIds.join() === 'a', JSON.stringify(outBook.results));

  // The collapse only joins matches that are one customer: an email that two
  // different customers carry is still a question for Find duplicates.
  const book2 = BOOK.concat([{ id: 'b', firstName: 'Brian', lastName: 'Cole', phone: '5135550202' }]);
  const outTwo = await call([
    { firstName: 'Alice', lastName: 'Nguyen', phone: '513-555-0101', email: 'shared@mail.test' },
    { firstName: 'Brian', lastName: 'Cole', phone: '513-555-0202', email: 'shared@mail.test' },
  ], book2);
  ok('handler: one email on two different customers stays "review, several strong" (not collapsed)',
    outTwo.results[0].decision === 'attach' && outTwo.results[1].decision === 'review'
      && outTwo.results[1].reasons.indexOf('several-strong') !== -1
      && outTwo.results[1].candidateIds.slice().sort().join() === '__row0,b', JSON.stringify(outTwo.results[1]));

  // Through the importer: only the first row of the three is saved.
  const r = (f, l, p, e) => [f, l, p, e, ''].join(',') + '\n';
  const hc = loadImporter('real');
  const htmlc = await importCsv(hc, HEAD5 + r('Robert', 'Smith', '513-555-7001', '') + r('Robert', 'Smith', '513-555-7001', 'rsmith@mail.test') + r('Bob', 'Smith', '', 'rsmith@mail.test'));
  ok('importer: one customer in three rows (phone / phone + email / email) is imported once, the two repeats counted',
    names(hc).join() === 'Robert' && skippedOn(htmlc) === 2, 'imported: ' + names(hc).join(', ') + '; skipped: ' + skippedOn(htmlc));
  const hd = loadImporter('real');
  const htmld = await importCsv(hd, HEAD5 + r('Alice', 'Nguyen', '513-555-0101', 'alice@mail.test') + r('Ally', 'Nguyen', '', 'alice@mail.test'));
  ok('importer: a book customer, then a row that brings a new email, then that email under another first name: nothing imported, both skipped',
    names(hd).length === 0 && skippedOn(htmld) === 2, 'imported: ' + names(hd).join(', ') + '; skipped: ' + skippedOn(htmld));
}

console.log('MORE THAN ONE SERVER BATCH: a repeat of a row from an earlier batch of 300 is still caught');
{
  // 305 different customers (distinct phone, name and house number), then
  // rows past the 300-row batch edge.
  const many = [];
  for (let i = 0; i < 305; i++) {
    many.push('Cust' + i + ',Lane' + i + ',513-555-' + String(1000 + i) + ',"' + (2000 + i) + ' Test Ave, Mason, OH 45040"\n');
  }
  const repeatOfFirst = 'Cust0,Lane0,513-555-1000,"2000 Test Ave, Mason, OH 45040"\n';               // row 0 again, row 305
  const samePhoneOnly = 'Zed,Other,513-555-1001,"77 Birch Ln, Lebanon, OH 45036"\n';                  // row 1's phone, new person/address
  const sameStreetOtherZip = 'Yan,Wells,513-555-1999,"2301 Test Ave, Lebanon, OH 45036"\n';           // row 301's number + street, other ZIP
  const brandNew = 'Xia,Park,513-555-1998,"41 Cedar Way, Mason, OH 45040"\n';
  const h = loadImporter('real');
  const html = await importCsv(h, HEAD + many.join('') + repeatOfFirst + samePhoneOnly + sameStreetOtherZip + brandNew);
  // Each 300-row slice is asked just before it is saved (SERVER_BATCH in
  // data-import.js): this fails if customer-match-client.js changes its batch
  // size without it.
  ok('control: the file went to the server in a batch of 300 and then the rest', h.calls.batches.join() === '300,9', 'batches: ' + h.calls.batches.join());
  ok('a repeat (same phone and address) of a row in the first batch is not imported again',
    names(h).filter((n) => n === 'Cust0').length === 1, 'Cust0 imported ' + names(h).filter((n) => n === 'Cust0').length + ' times');
  ok('the same phone on a different person past the batch edge is skipped too (the phone is the unambiguous signal)',
    names(h).indexOf('Zed') === -1, 'Zed imported: ' + (names(h).indexOf('Zed') !== -1));
  ok('same house number and street in another ZIP, past the batch edge, is a different customer: imported (the original bug stays fixed)',
    names(h).indexOf('Yan') !== -1, 'Yan imported: ' + (names(h).indexOf('Yan') !== -1));
  ok('a new customer past the batch edge is imported', names(h).indexOf('Xia') !== -1);
  ok('305 + Yan + Xia landed, the two repeats are counted',
    names(h).length === 307 && skippedOn(html) === 2, 'imported: ' + names(h).length + '; skipped: ' + skippedOn(html));
  ok('the repeat leaves no review flag behind and the first-batch rows carry none',
    h.calls.addDoc.every((d) => !d.dupReview));
}

console.log('BATCH EDGE, EVERY SIGNAL: a repeat of an earlier row is skipped on email and on name + address too, not only on the phone');
{
  // The server rule treats the email, the name + street and the name + ZIP as
  // strong. It only sees what is saved, so each 300-row slice is asked after
  // the slice before it was saved. A repeat in a later slice must be skipped
  // for each of those signals, at every edge.
  const HEAD5 = 'First Name,Last Name,Phone,Email,Address\n';
  const fill = (n) => {
    const out = [];
    for (let k = 0; k < n; k++) {
      out.push('C' + k + ',L' + k + ',513-555-' + String(1000 + k) + ',c' + k + '@mail.test,"' + (2000 + k) + ' Test Ave, Mason, OH 45040"\n');
    }
    return out;
  };
  const repeat = {
    email:    (k) => 'Zed,Other,513-555-9999,c' + k + '@mail.test,"9 Oak Ln, Lebanon, OH 45036"\n',            // the email only
    nameAddr: (k) => 'C' + k + ',L' + k + ',,,"' + (2000 + k) + ' Test Ave, Mason, OH 45040"\n',                // name + address, no phone or email
    phone:    (k) => 'Zed,Other,513-555-' + String(1000 + k) + ',zz@mail.test,"9 Oak Ln, Lebanon, OH 45036"\n', // the phone only
    exact:    (k) => fill(k + 1)[k],                                                                              // the same row again
  };
  const cases = [
    // [rows before the repeat, which earlier row it repeats, signal]
    [299, 0, 'email'],       // control: the repeat is in the first batch
    [300, 0, 'email'], [300, 0, 'nameAddr'], [300, 0, 'phone'], [300, 0, 'exact'],
    [301, 0, 'email'], [301, 0, 'nameAddr'],
    [600, 0, 'email'], [600, 0, 'nameAddr'],
    [600, 300, 'email'], [600, 300, 'nameAddr'], // a third-batch row that repeats a second-batch row
  ];
  const expectBatches = (n) => { const b = []; let left = n + 1; while (left > 0) { b.push(Math.min(300, left)); left -= 300; } return b.join(); };
  for (const [n, target, signal] of cases) {
    const h = loadImporter('real');
    const html = await importCsv(h, HEAD5 + fill(n).join('') + repeat[signal](target));
    const label = n + ' rows + a repeat of row ' + target + ' by ' + signal;
    ok('(' + label + ') the repeat is skipped and counted, the ' + n + ' real customers land',
      h.calls.addDoc.length === n && skippedOn(html) === 1,
      'imported: ' + h.calls.addDoc.length + '; skipped: ' + skippedOn(html));
    ok('(' + label + ') the file went to the server one slice at a time',
      h.calls.batches.join() === expectBatches(n), 'batches: ' + h.calls.batches.join());
  }
}

console.log('SERVER ANSWERS THE FIRST SLICE ONLY: the later slice falls back to the local check');
{
  const rows = [];
  for (let k = 0; k < 300; k++) rows.push('P' + k + ',Q' + k + ',513-555-' + String(1000 + k) + ',"' + (3000 + k) + ' Pine Rd, Mason, OH 45040"\n');
  const h = loadImporter('down-second');
  const html = await importCsv(h, HEAD + rows.join('') + rows[0] + 'New,Person,513-555-8888,"8 Fir Ct, Mason, OH 45040"\n');
  ok('control: the first call was answered and the second was not', h.calls.handler === 1, 'handler calls: ' + h.calls.handler);
  ok('the repeat in the unanswered slice is skipped by the local check; the new customer lands',
    h.calls.addDoc.length === 301 && names(h).indexOf('New') !== -1 && skippedOn(html) === 1,
    'imported: ' + h.calls.addDoc.length + '; skipped: ' + skippedOn(html));
}

console.log('A BOOK THAT ALREADY HOLDS A DUPLICATE PAIR: a row that strongly matches the pair is a duplicate, not a new customer');
{
  // Find duplicates has not been run yet: the book holds Alice twice (same
  // phone). A row for Alice matches both strongly, so the server answers
  // 'review, several-strong' ("never guess which"). The importer treats a
  // strong match on an existing customer as already in the CRM: skipped.
  const PAIR = BOOK.concat([{ id: 'a2', firstName: 'Alicia', lastName: 'Nguyen', phone: '5135550101', address: '4 Oak St, Lebanon, OH 45036' }]);
  const probe = { firstName: 'Alice', lastName: 'Nguyen', phone: '513-555-0101', address: '123 Main St, Mason, OH 45040' };
  const deps = { db: {}, loadTenantLeads: async () => PAIR.map((l) => Object.assign({}, l)), recordDecision: async () => {} };
  const out = await F.handleCheckCustomerMatch({ auth: { uid: 'co-1', token: { companyId: 'co-1' } }, data: { probes: [probe], dryRun: true } }, deps);
  ok('control, handler: a row matching both customers of a duplicate pair still answers review / several-strong',
    out.results[0].decision === 'review' && out.results[0].reasons.indexOf('several-strong') !== -1
      && out.results[0].candidateIds.slice().sort().join() === 'a,a2', JSON.stringify(out.results[0]));

  const once = loadImporter('real', PAIR);
  const htmlOnce = await importCsv(once, HEAD + ROW.alice);
  ok('a customer who is in the book twice, listed once: nothing imported, the row is skipped',
    names(once).length === 0 && skippedOn(htmlOnce) === 1, 'imported: ' + names(once).join(', ') + '; skipped: ' + skippedOn(htmlOnce));

  const thrice = loadImporter('real', PAIR);
  const htmlThrice = await importCsv(thrice, HEAD + ROW.alice + ROW.alice + ROW.alice);
  ok('...listed three times: nothing imported, all three skipped (no copy per listing)',
    names(thrice).length === 0 && skippedOn(htmlThrice) === 3, 'imported: ' + names(thrice).join(', ') + '; skipped: ' + skippedOn(htmlThrice));

  const mixed = loadImporter('real', PAIR);
  const htmlMixed = await importCsv(mixed, HEAD + ROW.carol + ROW.alice + ROW.dan);
  ok('the rest of the file is unaffected: a new street and a "maybe" (Dan, flagged) still land',
    names(mixed).join() === 'Carol,Dan' && !!byName(mixed, 'Dan').dupReview && skippedOn(htmlMixed) === 1,
    'imported: ' + names(mixed).join(', ') + '; skipped: ' + skippedOn(htmlMixed));
}

console.log('OFFLINE, A 5-DIGIT HOUSE NUMBER: the house number is never read as a ZIP');
for (const mode of ['down', 'absent']) {
  const label = mode === 'down' ? 'callable fails' : 'client not loaded';
  const BIG = [{ id: 'a', firstName: 'Alice', lastName: 'Nguyen', phone: '5135550101', address: '12345 Reading Rd, Mason, OH 45040' }];
  // The same person and street, no ZIP in the file: still the same address.
  const h = loadImporter(mode, BIG);
  const html = await importCsv(h, HEAD + 'Alice,Nguyen,,"12345 Reading Rd"\n');
  ok('(' + label + ') same 5-digit house number + street, ZIP on only one side: skipped as the same address',
    names(h).length === 0 && skippedOn(html) === 1, 'imported: ' + names(h).join(', ') + '; skipped: ' + skippedOn(html));
  // A real ZIP on both sides still tells two houses apart.
  const h2 = loadImporter(mode, BIG);
  const html2 = await importCsv(h2, HEAD + 'Bob,Ortiz,,"12345 Reading Rd, Lebanon, OH 45036"\n');
  ok('(' + label + ') same 5-digit house number + street, a different ZIP on both sides: another house, imported',
    names(h2).join() === 'Bob' && skippedOn(html2) === 0, 'imported: ' + names(h2).join(', ') + '; skipped: ' + skippedOn(html2));
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) { console.log('FAILED:\n  - ' + fails.join('\n  - ')); process.exit(1); }
})().catch((e) => { console.error('HARNESS ERROR:', e && e.stack || e); process.exit(1); });

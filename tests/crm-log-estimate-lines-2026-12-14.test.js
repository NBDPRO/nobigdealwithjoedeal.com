/**
 * tests/crm-log-estimate-lines-2026-12-14.test.js — Bug 13 (J-021, P2).
 *
 * NBD-9417 live test (Dec 14): Log Estimate took one amount only, and the
 * Proposal generator said "Build an estimate" although a quote existed. Pins:
 *   1. docs/pro/js/log-estimate-lines.js: rows of text + one flat price, the
 *      total is their sum in cents, a half-filled row is refused with a reason.
 *   2. customer-photo-report-generator.js: Log Estimate has "+ Add line" rows,
 *      saves them as lineItems, and the estimate's amount is the lines' sum.
 *      With no lines the single Amount box works as before.
 *   3. customer-tasks-ui.js: a document that needs an estimate re-reads the
 *      list before refusing, so a Quick Quote or a logged estimate saved
 *      moments ago counts.
 *   4. No new boot tag on customer.html (it sits at its tag ceiling): the line
 *      math loads on first use.
 *
 * Zero deps. Run: node tests/crm-log-estimate-lines-2026-12-14.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');

let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? '\n      got: ' + JSON.stringify(detail) : '')); }
}

const LP = path.join(ROOT, 'docs/pro/js/log-estimate-lines.js');
const P = fs.existsSync(LP) ? require(LP) : null;

console.log('LOG ESTIMATE LINES — the math');
ok('module exists', !!P);
if (P) {
  const r = P.parse([{ text: 'Replace decking', price: '650' }, { text: 'Shingles over the repair', price: '480.00' }, { text: 'Flash the wall joint', price: '$220' }, { text: '', price: '' }]);
  ok('three lines, the blank row dropped', r.lines.length === 3 && !r.error, r);
  ok('total is the sum in cents', r.totalCents === 135000, r.totalCents);
  ok('cents are exact (no float drift)', P.parse([{ text: 'a', price: '0.10' }, { text: 'b', price: '0.20' }]).totalCents === 30);
  ok('a line with no price is refused with its number', /Line 2 needs a price/.test(P.parse([{ text: 'a', price: '1' }, { text: 'b', price: '' }]).error || ''));
  ok('a price with no description is refused', /Line 1 needs a description/.test(P.parse([{ text: '', price: '5' }]).error || ''));
  ok('a negative or bad price is refused', !!P.parse([{ text: 'a', price: '-5' }]).error && !!P.parse([{ text: 'a', price: 'abc' }]).error);
  const f = P.recordFields(r);
  ok('record total in dollars (classic shape)', f.amount === 1350 && f.grandTotal === 1350, f);
  ok('lineItems carry description, qty 1, price and cents',
    f.lineItems.length === 3 && f.lineItems[0].description === 'Replace decking' && f.lineItems[0].quantity === 1
      && f.lineItems[0].amount === 650 && f.lineItems[0].unitPrice === 650 && f.lineItems[0].amountCents === 65000, f.lineItems[0]);
  ok('money shows as $1,350.00', P.fmtCents(135000) === '$1,350.00');
}

// ── a small DOM for the modal ──────────────────────────────────────────────
function makeDom() {
  const byId = {};
  function node(tag) {
    const n = {
      tagName: String(tag).toUpperCase(), children: [], parentNode: null, style: {}, attrs: {}, listeners: {},
      value: '', disabled: false, type: '', placeholder: '', maxLength: 0,
      _id: '', _cls: '', _text: '',
      get id() { return n._id; }, set id(v) { n._id = v; byId[v] = n; },
      get className() { return n._cls; }, set className(v) { n._cls = v; },
      get textContent() { return n._text + n.children.map((c) => c.textContent).join(''); },
      set textContent(v) { n._text = String(v); n.children.forEach((c) => { c.parentNode = null; }); n.children = []; },
      setAttribute(k, v) { n.attrs[k] = String(v); if (k === 'id') n.id = v; },
      getAttribute(k) { return n.attrs[k]; },
      appendChild(c) { c.parentNode = n; n.children.push(c); if (c._id) byId[c._id] = c; return c; },
      insertBefore(c, ref) { c.parentNode = n; const i = n.children.indexOf(ref); n.children.splice(i < 0 ? n.children.length : i, 0, c); if (c._id) byId[c._id] = c; return c; },
      addEventListener(t, f) { (n.listeners[t] = n.listeners[t] || []).push(f); },
      fire(t) { (n.listeners[t] || []).forEach((f) => f({ target: n })); },
      focus() {},
      all() { const out = []; (function walk(x) { x.children.forEach((c) => { out.push(c); walk(c); }); })(n); return out; },
      querySelectorAll(sel) {
        if (sel === '.qq-row input') return n.all().filter((x) => x.tagName === 'INPUT' && x.parentNode && /\bqq-row\b/.test(x.parentNode._cls));
        return [];
      },
    };
    return n;
  }
  const modal = node('div');
  const grid = node('div'); modal.appendChild(grid);
  const type = node('select'); type.id = 'estimateType'; type.value = 'Good'; grid.appendChild(type);
  const amt = node('input'); amt.id = 'estimateAmount'; grid.appendChild(amt);
  const notesBlock = node('div'); modal.appendChild(notesBlock);
  const notes = node('textarea'); notes.id = 'estimateNotes'; notesBlock.appendChild(notes);
  return {
    node, byId, modal,
    document: { getElementById: (id) => byId[id] || null, createElement: node, addEventListener() {}, querySelectorAll: () => [] },
  };
}

console.log('\nLOG ESTIMATE — the modal and the save');
{
  const dom = makeDom();
  const writes = [];
  const toasts = [];
  const ctx = {
    console, setTimeout, Promise,
    document: dom.document,
    nbdModal: { open() {}, close() {} },
    NBDLogEstimateLines: P,
    _customerId: 'lead1',
    _userClaims: { companyId: 'co1' },
    auth: { currentUser: { uid: 'u1', email: 'rep@example.com' } },
    db: {},
    collection: () => 'estimates',
    doc: () => ({}),
    addDoc: async (c, rec) => { writes.push(rec); return { id: 'est1' }; },
    getDoc: async () => ({ exists: () => false }),
    updateDoc: async () => {},
    serverTimestamp: () => 'TS',
    showToast: (m, k) => toasts.push([m, k]),
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'docs/pro/js/customer-photo-report-generator.js'), 'utf8'), ctx);

  ctx.openEstimateModal();
  const wrap = dom.byId.estimateLinesWrap;
  ok('the modal gets a line items block above the notes', !!wrap && dom.modal.children.indexOf(wrap) === 1);
  const addBtn = wrap && wrap.all().find((x) => x.attrs['data-log-est-add'] === '1');
  ok('it has a "+ Add line" button', !!addBtn && addBtn.textContent === '+ Add line');
  const inputs = () => dom.byId.estimateLinesWrap.all().filter((x) => x.tagName === 'INPUT');
  addBtn.fire('click');
  const addBtn2 = () => dom.byId.estimateLinesWrap.all().find((x) => x.attrs['data-log-est-add'] === '1');
  addBtn2().fire('click');
  ok('two rows after two taps (text + price each)', inputs().length === 4, inputs().length);
  const [t1, p1, t2, p2] = inputs();
  t1.value = 'Replace decking'; t1.fire('input');
  p1.value = '650'; p1.fire('input');
  t2.value = 'Flash the wall joint'; t2.fire('input');
  p2.value = '220.50'; p2.fire('input');
  const amt = dom.byId.estimateAmount;
  ok('the Amount box shows the sum and is locked', amt.value === '870.50' && amt.disabled === true, [amt.value, amt.disabled]);
  ok('the total is shown in words', /Estimate total: \$870\.50/.test(dom.byId.estimateLinesTotal.textContent), dom.byId.estimateLinesTotal.textContent);

  (async () => {
    amt.value = '1'; // a stale box value never wins over the lines
    await ctx.saveEstimate();
    const rec = writes[0] || {};
    ok('saved once', writes.length === 1, writes.length);
    ok('amount and grandTotal are the lines\' sum', rec.amount === 870.5 && rec.grandTotal === 870.5, [rec.amount, rec.grandTotal]);
    ok('lines saved on the estimate', Array.isArray(rec.lineItems) && rec.lineItems.length === 2
      && rec.lineItems[1].description === 'Flash the wall joint' && rec.lineItems[1].amountCents === 22050, rec.lineItems);

    // A half-filled row is refused and nothing is written.
    ctx.openEstimateModal();
    addBtn2().fire('click');
    const [t3] = inputs();
    t3.value = 'No price yet'; t3.fire('input');
    await ctx.saveEstimate();
    ok('a line with no price: nothing saved, the reason shown', writes.length === 1 && toasts.some((x) => /Line 1 needs a price/.test(x[0])), toasts);

    // No lines: the single amount works as before, and no lineItems key.
    ctx.openEstimateModal();
    ok('reopening starts with no rows and an unlocked Amount', inputs().length === 0 && dom.byId.estimateAmount.disabled === false);
    dom.byId.estimateAmount.value = '1200';
    await ctx.saveEstimate();
    const rec2 = writes[1] || {};
    ok('amount-only save unchanged', writes.length === 2 && rec2.amount === 1200 && !('lineItems' in rec2), rec2);

    finishStatic();
  })().catch((e) => { console.error(e); process.exit(1); });
}

function finishStatic() {
  console.log('\nPROPOSAL — never refuses on a stale list');
  const tasks = fs.readFileSync(path.join(ROOT, 'docs/pro/js/customer-tasks-ui.js'), 'utf8');
  const gen = tasks.slice(tasks.indexOf('window.generateCustomerDoc = async function'));
  const reread = gen.indexOf('await window.loadEstimates(window._customerId)');
  const check = gen.indexOf('checkPrerequisites(type, data)');
  ok('generateCustomerDoc re-reads the estimates before the check', reread > 0 && check > reread);
  ok('only when the document needs an estimate and the list is empty',
    /_needsEst && !\(window\._customerEstimates \|\| \[\]\)\.length/.test(gen));
  ok('the proposal message names Quick Quote and Log Estimate',
    /proposal:\s*\{[^}]*Quick Quote[^}]*log an estimate/.test(tasks));
  ok('any saved estimate counts (quick_quote or logged), not only builder estimates',
    /_hasEstimate: estimates\.length > 0/.test(tasks));

  console.log('\nBOOT — no new tag on customer.html');
  const html = fs.readFileSync(path.join(ROOT, 'docs/pro/customer.html'), 'utf8');
  ok('log-estimate-lines.js is not a boot tag', html.indexOf('log-estimate-lines.js') === -1);
  const g = fs.readFileSync(path.join(ROOT, 'docs/pro/js/customer-photo-report-generator.js'), 'utf8');
  ok('it loads on first use through ScriptLoader', /ScriptLoader\.load\('\/pro\/js\/log-estimate-lines\.js\?v=\d+'\)/.test(g));
  ok('no innerHTML in the new rows code', !/_renderLogEstLines[\s\S]{0,3000}innerHTML/.test(g.slice(g.indexOf('function _renderLogEstLines'), g.indexOf('window.openEstimateModal'))));

  console.log('\n' + '─'.repeat(50) + '\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
}

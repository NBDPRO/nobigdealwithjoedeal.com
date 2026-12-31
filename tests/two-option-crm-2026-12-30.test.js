/**
 * tests/two-option-crm-2026-12-30.test.js: a quote with two options inside the CRM (J-135 Part B).
 *
 * Joe 2026-12-30: "Build it". Behind quickQuoteTwoOptions, off. This holds:
 *   - the lists say "$9,000 or $1,200", never $0, Draft or one of the two;
 *   - a pick told by phone goes through the server, at the price on the button;
 *   - no contract is made in the browser before the pick, or from the price of before it;
 *   - the pick shows on the timeline.
 * Made-up names and prices. Zero deps. Run: node tests/two-option-crm-2026-12-30.test.js
 */
'use strict';
const path = require('path'), vm = require('vm');
const K = require('./lib/src-kit');
const ROOT = path.join(__dirname, '..'), FN = path.join(ROOT, 'functions');
const t = K.suite('Two-option quotes: in the CRM (J-135 Part B, off)');
const ok = (name, cond, detail) => t.ok(name, cond, detail === undefined || cond ? undefined : JSON.stringify(detail));

const TO = require(path.join(FN, 'two-option-logic.js')), QQ = require(path.join(FN, 'quick-quote-logic.js')), Quote = require(path.join(FN, 'quick-quote.js'));
const CER = require(path.join(FN, 'customer-estimate-rows.js')), Law = require(path.join(FN, 'ky-insurance-law.js'));
const NBD = QQ.NBD_OWNER_UID;
const LEAD = { userId: NBD, companyId: NBD, firstName: 'Pat', lastName: 'Sample', email: 'pat@example.com', jobType: 'cash' };
const TWO = { options: [{ name: 'Full roof replacement', price: '9000', items: 'New underlayment' }, { name: 'Roof repair', price: '1200.50', items: 'Replace the damaged shingles' }], recommended: 'a' };
const open = (over) => JSON.parse(JSON.stringify(Object.assign({ id: 'q1', userId: NBD, companyId: NBD, leadId: 'L1' }, TO.toEstimateRecord(TO.buildModel({ two: TWO, lead: LEAD, who: 'Joe', number: 'Q-1', quoteDate: '2026-12-30', validThrough: '2027-01-29', company: QQ.companyFor(NBD) })), over)));
const picked = (id) => Object.assign(open(), JSON.parse(JSON.stringify(TO.pickedRecord(open(), id, { lead: LEAD }, { atMs: 1798600000000, by: 'customer' }).record)));

(async () => {
  // ── the lists ────────────────────────────────────────────────────────────
  {
    const s = CER.pickState(open());
    ok('the lists get both prices, in the words the rest of the CRM uses', s.open === true && s.prices === '$9,000 or $1,200.50' && s.prices === TO.priceWords(TO.read(open())), s);
    ok('after the pick it says which one, and the price is the ordinary total', CER.pickState(picked('b')).open === false && CER.pickState(picked('b')).note === 'Picked: Roof repair' && CER.estimateValue(picked('b')) === 1200.5);
    ok('every other estimate is untouched', [null, {}, { type: 'quick_quote', quickQuote: {} }, { type: 'quick_quote', quickQuote: { options: [{}, {}] } }, { grandTotal: 5, quickQuote: { twoOptions: { options: [{}, {}] } } }].every((e) => CER.pickState(e) === null));
    ok('it agrees with the rules module on what is open', [open(), picked('a'), { type: 'quick_quote', quickQuote: { twoOptions: { options: [{}] } } }].every((e) => !!(CER.pickState(e) || {}).open === TO.isOpen(e)));
    ok('the lists read the two prices while it waits, and nothing after the pick or for any other estimate', CER.openPrices(open()) === CER.pickState(open()).prices && / or /.test(CER.openPrices(open())) && [null, {}, picked('a')].every((e) => CER.openPrices(e) === ''));
    ok('docs and functions copies are the same', K.read('docs/pro/js/customer-estimate-rows.js') === K.read('functions/customer-estimate-rows.js'));
    const uses = { 'customer-bootstrap.module.js': 4, 'customer-estimate-hub.js': 1, 'customer-smart-followup-panel.js': 1, 'notif-bell.js': 1, 'dashboard-widgets.js': 1, 'dashboard-bootstrap.module.js': 1, 'customer-tasks-ui.js': 1, 'doc-preflight.js': 1, 'document-generator.js': 1 };
    Object.keys(uses).forEach((f) => ok(f + ' asks before it prints a price or takes one', (K.read('docs/pro/js/' + f).match(/pickState|\bopenPrices\?\./g) || []).length >= uses[f]));
  }

  // ── a pick told by phone ─────────────────────────────────────────────────
  {
    const act = async (body, o) => {
      o = o || {};
      const docs = { 'estimates/q1': o.est || open(), 'leads/L1': LEAD, ['feature_flags/' + NBD]: { quickQuoteTwoOptions: o.on !== false } }, asked = [];
      const deps = { db: { collection: () => ({ get: async () => ({ docs: [] }) }), doc: (p) => ({ get: async () => ({ exists: !!docs[p], data: () => docs[p] }) }) }, env: {}, now: () => 5, KyLaw: Law, SendGuard: { callerCanAccessLead: () => o.mine !== false }, isPlatformTenant: () => true, logger: { warn() {} },
        stripe: () => ({ checkout: { sessions: { expire: async (id) => { asked.expired = id; } } } }), staffPick: async (_db, q) => { asked.push(q); if (o.refuse) { const e = new Error('x'); e.answer = { status: 409, body: { code: 'signed', error: 'Already signed.' } }; throw e; } return { option: TO.read(docs['estimates/q1']).options[1], jobValueSet: true, held: '', oldLink: o.link || null }; } };
      let r = null, code = '';
      try { r = await Quote.handle(deps, { uid: NBD, companyId: NBD, role: o.role || 'admin' }, Object.assign({ quoteId: 'q1', action: 'pick', optionId: 'b', cents: 120050 }, body)); } catch (e) { code = e.code || e.message; }
      return { r, code, asked };
    };
    const good = await act();
    ok('it carries who, which option and the price that was on the button', good.r && good.r.picked.name === 'Roof repair' && good.asked[0].uid === NBD && good.asked[0].cents === 120050 && good.asked[0].leadId === 'L1', good);
    ok('the card page open on the old price is closed', (await act(null, { link: { session: { id: 'cs_1' } } })).asked.expired === 'cs_1');
    const no = async (name, code, body, o) => { const x = await act(body, o); ok(name, x.code === code && x.asked.length === 0, x); };
    await no('no price: refused', 'bad_request', { cents: undefined });
    await no('an option that is not there: refused', 'bad_request', { optionId: 'c' });
    await no('a one-price quote: refused', 'bad_request', null, { est: Object.assign(open(), { quickQuote: { lines: [] } }) });
    await no('switch off: refused', 'two_options_off', null, { on: false });
    await no('a view-only account: refused', 'role', null, { role: 'viewer' });
    await no('someone else\'s customer: refused', 'forbidden', null, { mine: false });
    ok('what the server refuses is passed on as it is', (await act(null, { refuse: true })).code === 'signed');
  }

  // ── no contract before the pick, in the browser ──────────────────────────
  {
    const src = K.read('docs/pro/js/document-generator.js'), i = src.indexOf('  async _pickGate('), body = src.slice(i, src.indexOf('\n  },', i) + 4);
    const gate = async (type, o) => {
      const w = Object.assign({ NBDCustomerEstimateRows: CER, _customerId: 'L1', _currentLead: { id: 'L1' }, _customerEstimates: [open()], doc: (_d, _c, id) => id, getDoc: async () => ({ exists: () => true, data: () => (o && o.now) || open() }) }, o && o.w);
      return vm.runInNewContext('({' + body + '})', { window: w })._pickGate(type, (o && o.data) || {});
    };
    ok('contract, proposal and work authorization are stopped, with what to do', (await Promise.all(['contract', 'proposal', 'work_authorization'].map((x) => gate(x)))).every((m) => m === TO.NOT_PICKED));
    ok('a bill and a payment agreement too, in their own words', /so the bill carries the right price/.test(await gate('invoice')) && (await gate('payment_agreement')) !== '');
    ok('other papers and blank previews are not', (await gate('photo_report')) === '' && (await gate('contract', { data: { _isBlankPreview: true } })) === '');
    ok('from the dashboard too', (await gate('contract', { data: { leadId: 'L1' }, w: { _customerEstimates: undefined, _customerId: null, _currentLead: null, _estimates: [open()], _leads: [{ id: 'L1' }] } })) === TO.NOT_PICKED);
    ok('another customer\'s open quote stops nothing', (await gate('contract', { w: { _customerEstimates: [open({ leadId: 'L2' })] } })) === '');
    const other = { id: 'e2', leadId: 'L1', grandTotal: 800 };
    ok('a contract for other priced work goes ahead', (await gate('contract', { w: { _customerEstimates: [open(), other], _currentLead: { id: 'L1', primaryEstimateId: 'e2' } } })) === '');
    ok('picked a moment ago: reload first, so it is not the old price', /just picked.*Reload the page/.test(await gate('contract', { now: picked('b') })));
    ok('…even when this page still holds an older priced estimate as the primary', /just picked/.test(await gate('contract', { now: picked('b'), w: { _customerEstimates: [open(), other], _currentLead: { id: 'L1', primaryEstimateId: 'e2' } } })));
    ok('after the pick it goes ahead', (await gate('contract', { w: { _customerEstimates: [picked('b')], _currentLead: { id: 'L1', primaryEstimateId: 'q1' } } })) === '');
    ok('generate() asks it before anything is drawn', /const _unpicked = await this\._pickGate\(type, data\);\s*if \(_unpicked\)[^\n]*return; \}/.test(src));
  }

  // ── signed on the phone, on the wrong paper ──────────────────────────────
  {
    const src = K.read('docs/pro/js/document-generator.js'), i = src.indexOf('async _recordInPersonSignature('), body = src.slice(i, src.indexOf('\n  },', i) + 4), said = [];
    const sign = async (err) => { said.length = 0; await vm.runInNewContext('({' + body + '})', { window: { _functions: {}, _httpsCallable: () => async () => { throw err; } }, showToast: (m) => said.push(m), console: { warn() {} } })._recordInPersonSignature('L1', 'd1', {}); return said.join('|'); };
    ok('the wrong paper: it says why, and never to move the card by hand', await sign(Object.assign(new Error(TO.NOT_PICKED), { details: { twoOptions: true } })) === TO.NOT_PICKED + ' The card did not move.');
    ok('any other failure says what it always said', /Move it to Contract Signed by hand/.test(await sign(new Error('down'))));
  }

  // ── a copy ───────────────────────────────────────────────────────────────
  {
    const src = K.read('docs/pro/js/dashboard-bootstrap.module.js'), i = src.indexOf('window._duplicateEstimate = async'), body = src.slice(i, src.indexOf('\n  };', i) + 5);
    let made = null;
    const w = { NBDCustomerEstimateRows: CER, _estimates: [Object.assign(picked('b'), { sentAt: 1, sharedWithHomeowner: true, status: 'Sent' })], _user: { uid: NBD } };
    let asked = '';
    w.ScriptLoader = { load: async (u) => { asked = u; w.NBDTwoOptions = TO; } };
    vm.runInNewContext(body, { window: w, addDoc: async (_c, v) => { made = v; return { id: 'n' }; }, collection: () => ({}), db: {}, serverTimestamp: () => 'TS', loadEstimates: async () => {}, console });
    await w._duplicateEstimate('q1');
    ok('a copy of a picked quote has both options, no pick, no price, and was never sent', TO.isOpen(made) && made.grandTotal === null && made.lineItems.length === 0 && !made.sentAt && !made.sharedWithHomeowner && made.status === 'Draft' && made.quickQuote.twoOptions.options.length === 2, made);
    ok('the rules file is fetched for such a quote only, and with none of it no copy is made', /^\/pro\/js\/two-option-logic\.js\?v=1$/.test(asked) && await (async () => {
      asked = ''; w._estimates.push({ id: 'e9', leadId: 'L1', grandTotal: 800 }); await w._duplicateEstimate('e9'); const plain = asked === '' && made.grandTotal === 800;
      made = null; w.ScriptLoader.load = async () => { throw new Error('offline'); };
      return plain && (await w._duplicateEstimate('q1')) === null && made === null;
    })());
    ok('…and the quote it came from keeps its pick', TO.isPicked(w._estimates[0]) && w._estimates[0].quickQuote.lines.length === 1);
  }

  // ── the timeline and the sheet ───────────────────────────────────────────
  {
    const row = require(path.join(ROOT, 'docs/pro/js/call-timeline.js')).fromActivity('pick-q1-5', { type: 'quote_option_picked', label: 'Customer picked Roof repair', message: '$1,200.50. Picked, not signed.', notPicked: 'Full roof replacement ($9,000.00)', createdAt: { toMillis: () => 5 } });
    ok('the timeline shows the pick, the price, and the one not picked', row && row.title === 'Customer picked Roof repair' && /Picked, not signed\. Not picked: Full roof replacement/.test(row.desc), row);

    const el = (tag) => ({ tag, attrs: {}, on: {}, kids: [], _t: '', get textContent() { return this._t + this.kids.map((k) => k.textContent).join(' '); }, set textContent(v) { this._t = String(v); this.kids = []; }, setAttribute(k, v) { this.attrs[k] = v; }, addEventListener(k, f) { this.on[k] = f; }, appendChild(k) { this.kids.push(k); return k; } });
    const w = { NBDTwoOptions: TO, NBDQuickQuote: QQ };
    vm.runInNewContext(K.read('docs/pro/js/two-option-editor.js'), { window: w, document: { createElement: el }, Date });
    const all = (n, out) => { out.push(n); n.kids.forEach((k) => all(k, out)); return out; };
    const panel = (est, signed, main, ranOut) => { const rec = []; const box = w.NBDTwoOptionEditor.pickPanel(TO.read(est), { signed, main: main !== false, ranOut, record: (o, words) => rec.push([o.id, o.cents, words]) }); return { text: box.textContent, buttons: all(box, []).filter((n) => n.tag === 'button'), rec }; };
    let p = panel(open());
    p.buttons[1].on.click();
    ok('waiting: one button for each option, with its price', /Waiting on their pick/.test(p.text) && p.buttons.length === 2 && /They picked Roof repair, \$1,200\.50/.test(p.buttons[1]._t) && p.rec[0][0] === 'b' && p.rec[0][1] === 120050 && /job value/.test(p.rec[0][2]), p.text);
    p = panel(picked('b'));
    ok('picked: who, when, the price, the one not picked, and a way to switch', /Picked, not signed/.test(p.text) && /Roof repair, \$1,200\.50\. Picked by the customer on/.test(p.text) && /Not picked: Full roof replacement/.test(p.text) && p.buttons.length === 1 && /Switch to Full roof replacement/.test(p.buttons[0]._t), p.text);
    ok('picked, but the job runs on another estimate: it says to make this one primary first', /Make it primary before you send a contract/.test(panel(picked('b'), false, false).text) && !/Make it primary/.test(p.text));
    p = panel(picked('b'), true);
    const late = panel(open(), false, true, 'January 29, 2027'), sw = panel(picked('b'), false, true, 'January 29, 2027');
    late.buttons[1].on.click(); sw.buttons[0].on.click();
    ok('prices past their last day: it says so on the sheet and again in the question, for a pick and for a switch', [late, sw].every((x) => /ran out on January 29, 2027\. Record a pick only if you still stand by them/.test(x.text) && /^These prices ran out on January 29, 2027\. /.test(x.rec[0][2])) && !/ran out/.test(panel(open()).text) && !/ran out/.test(panel(picked('b'), true, true, 'January 29, 2027').text), [late.text, late.rec, sw.text]);
    ok('signed: no switching', /Picked and signed/.test(p.text) && p.buttons.length === 0);
  }
  t.done();
})().catch((e) => { console.error(e); process.exit(1); });

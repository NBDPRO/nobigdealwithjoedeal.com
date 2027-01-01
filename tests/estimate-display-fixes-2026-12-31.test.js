/**
 * tests/estimate-display-fixes-2026-12-31.test.js — J-146 (items 10, 12 and 13).
 * Every name, price and job is made up.
 *
 *   10. The builder rounded the tax and each line to whole dollars, the customer
 *       record printed "$1,234.5", and the estimate summary said "0.00 SQ" on a
 *       window job, "1.00ea", and nothing about the options.
 *   12. Closing a preview asked "Close without saving?" right after a save.
 *   13. Two catalog sentences that print on an insurance scope talked about rot.
 *
 * Zero deps. Run: node tests/estimate-display-fixes-2026-12-31.test.js
 */
'use strict';
const vm = require('vm');
const K = require('./lib/src-kit');
const world = require('./lib/estimate-world');
const t = K.suite('Estimate screens: cents, options, no false warning (J-146)');
const ok = t.ok;
const copy = (v) => JSON.parse(JSON.stringify(v));

const W = world(true), byId = {}, opened = [];
W._userClaims = { companyId: W.NBDTenantRules.OWNER_UID };
W.document.getElementById = (id) => (byId[id] = byId[id] || Object.assign(W.document.createElement('div'), {
  id, children: [], options: [], removeAttribute() {}, replaceChildren() {}, insertBefore: (n) => n, after() {}, contains: () => true, scrollIntoView() {} }));
W._user = { uid: 'u-test' };
W._leads = [{ id: 'L1', firstName: 'Pat', lastName: 'Sample', address: '100 Example St, Dayton, OH 45402' }];
W._functions = {}; W._httpsCallable = () => async () => { throw new Error('no server here'); };
W.NBDEstimateCheck = { clear: async () => true };
W.NBDDocViewer = { open: (o) => opened.push(o) };
W.nbdConfirm = async () => true;
let stored = null;
W._saveEstimate = async (doc) => { stored = copy(doc); W._editingEstimateId = null; return 'saved1xyz'; };
const V2 = W.EstimateV2UI, st = () => V2.getState();
const summary = { document: { getElementById: () => null } };
vm.runInNewContext(K.read('docs/pro/js/estimate-preview.js'), { window: summary, document: summary.document });

(async () => {
  V2.open({ leadId: 'L1' });
  V2.setJobMode('cash');
  V2.addCustomLine({ desc: 'Two new windows', amount: '3400.40', pick: true });
  V2.addCustomLine({ desc: 'The same with wood trim', amount: '4700', pick: true });
  Object.assign(st(), { noSalesTax: false, county: 'hamilton-oh' });
  V2.setOptIn('ohpOn', false);

  // ── 10. the builder ──────────────────────────────────────────────────────
  const e = V2._test.effectiveEstimate(), roll = byId.v2rollup.innerHTML;
  ok('control: the tax has cents', Math.round(e.tax * 100) % 100 !== 0, e.tax);
  ok('the builder shows the tax to the cent', roll.indexOf('Tax: <strong>$' + e.tax.toFixed(2) + '</strong>') !== -1, roll);
  ok('…and each line too', byId.v2scopeList.innerHTML.indexOf('<div class="total">$3,400.40</div>') !== -1);

  // ── 10. the customer record ──────────────────────────────────────────────
  const usd = vm.runInNewContext('(' + K.sliceFn(K.read('docs/pro/js/customer-bootstrap.module.js'), '_usd', { unique: true }) + ')');
  ok('the customer record prints both digits of the cents, or none', [1234.5, '1234.50', 4100, 0.1 + 0.2, '', null].map(usd).join(' ') === '$1,234.50 $1,234.50 $4,100 $0.30 $0 $0', [1234.5, 4100].map(usd));
  ok('no money on that page is printed the old way', !/\$'?\s*\+?\s*\$?\{?(?:parseFloat\(est|_jvNum|subtotal|tax|total|newVal)[^;\n]{0,24}\.toLocaleString\(\)/.test(K.read('docs/pro/js/customer-bootstrap.module.js')));

  // ── 10. the summary sheet ────────────────────────────────────────────────
  const P = summary.EstimatePreview, doc = copy(V2._test.buildSavePayload(e, st()));
  const v = P._normalize(doc);
  ok('a job with no roof has no "0.00 SQ"', v.sq === null && P._normalize({ sq: 24.5 }).sq === '24.50' && P._normalize({}).sq === null, v.sq);
  ok('a quantity reads "1 ea", not "1.00ea"', v.lines[0].qty === '1 ea', v.lines[0]);
  ok('…with the part after the point kept when there is one', [['24.50SQ', '24.5 SQ'], ['1,250.00 SF', '1,250 SF'], ['10', '10'], ['', ''], ['-1.00 ea', '-1 ea'], ['about 3', 'about 3'], ['0.25 HR', '0.25 HR']].every(([a, b]) => P._qtyText(a) === b), ['24.50SQ', '1,250.00 SF', '10', 'about 3'].map(P._qtyText));
  ok('the summary lists every option, with its total and terms', v.options.length === 2 && v.options[1].totalCents > 0 && /due|No deposit/.test(v.options[1].terms), v.options);
  const src = K.read('docs/pro/js/estimate-preview.js');
  ok('…and what a rep typed in them is escaped', /esc\(\(o\.label \|\| 'Option ' \+ o\.n\)/.test(src) && /esc\(o\.terms\)/.test(src));

  // ── 12. closing a preview ────────────────────────────────────────────────
  await V2.finalize('retail-quote');
  ok('a preview of unsaved work still warns', opened[opened.length - 1].unsaved === true);
  await V2.save();
  ok('control: it saved', !!stored && stored.quoteOptions.length === 2);
  await V2.finalize('retail-quote');
  ok('a preview right after a save does not', opened[opened.length - 1].unsaved === false && typeof opened[opened.length - 1].onSave === 'function');
  V2.addCustomLine({ desc: 'Haul away', amount: '75' });
  await V2.finalize('retail-quote');
  ok('changed since the save: it warns again', opened[opened.length - 1].unsaved === true);
  const rule = /dirty = (\(\(typeof currentContext\.onSave[\s\S]*?\)\));\n/.exec(K.read('docs/pro/js/nbd-doc-viewer.js'))[1];
  const warns = (opts, ctx) => vm.runInNewContext(rule, { opts, currentContext: Object.assign({ html: '<p></p>' }, ctx) });
  const save = () => {};
  ok('the viewer: every other caller keeps its warning', warns({}, { onSave: save }) === true && warns({ unsaved: true }, { onSave: save }) === true && warns({ unsaved: false }, { onSave: save }) === false);
  ok('…and saved work with a signature on the page still warns', warns({ unsaved: false }, { onSave: save, html: '<i data-nbd-sig="x">' }) === true && warns({ unsaved: false }, { onSave: save, onSendForSignature: save }) === true);

  // ── 13. an insurance scope ───────────────────────────────────────────────
  const cat = W.NBD_XACT_CATALOG, all = cat.items || cat.all || Object.values(cat.byCode || {});
  const ROT = /\brot(?:s|ted|ten|ting)?\b|\bdecay/i;
  const said = (all || []).filter((i) => i && ROT.test(String(i.reason || '')) && !ROT.test(String(i.name || ''))).map((i) => i.code);
  ok('control: the catalog was read', (all || []).length > 100, (all || []).length);
  ok('no line that is not itself a rot repair explains itself with rot', said.length === 0, said);
  t.done();
})();

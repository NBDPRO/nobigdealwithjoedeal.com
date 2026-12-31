/**
 * tests/estimate-number-stable-2026-12-31.test.js — J-146 (item 1). Every name,
 * price and job is made up.
 *
 * Each preview made a new estimate number, so two copies of one quote never
 * had the same one, and nothing saved it. An estimate now has one number: made
 * on its first preview or save, saved with it, the same on every copy, and new
 * on a "Save as copy".
 *
 * Zero deps. Run: node tests/estimate-number-stable-2026-12-31.test.js
 */
'use strict';
const K = require('./lib/src-kit');
const world = require('./lib/estimate-world');
const t = K.suite('One estimate, one number (J-146)');
const ok = t.ok;
const copy = (v) => JSON.parse(JSON.stringify(v));

const W = world(true), byId = {}, opened = [], saved = [];
W._userClaims = { companyId: W.NBDTenantRules.OWNER_UID };
W.document.getElementById = (id) => (byId[id] = byId[id] || Object.assign(W.document.createElement('div'), {
  id, children: [], options: [], removeAttribute() {}, replaceChildren() {}, insertBefore: (n) => n, after() {}, contains: () => true, scrollIntoView() {} }));
W._user = { uid: 'u-test' };
W._leads = [{ id: 'L1', firstName: 'Pat', lastName: 'Sample', address: '100 Example St, Dayton, OH 45402' }];
W._tenantIdPrefix = async () => 'NBD';
W._functions = {}; W._httpsCallable = () => async () => { throw new Error('no server here'); };
W.NBDEstimateCheck = { clear: async () => true };
W.NBDDocViewer = { open: (o) => opened.push(o) };
W.confirm = () => true;
W.nbdConfirm = async () => true;
W._saveEstimate = async (doc) => {
  const id = W._editingEstimateId || 'saved' + (saved.length + 1) + 'xyz';
  saved.push(Object.assign({ id }, copy(doc)));
  W._editingEstimateId = null;
  return id;
};
const V2 = W.EstimateV2UI, st = () => V2.getState();
const printed = () => (/Estimate #([^<]+)</.exec(opened[opened.length - 1].html) || [])[1];
const payload = () => copy(V2._test.buildSavePayload(V2._test.effectiveEstimate(), st()));

(async () => {
  V2.open({ leadId: 'L1' });
  V2.setJobMode('cash');
  V2.addCustomLine({ desc: 'Two new windows', amount: '3400' });
  ok('no number until a copy is made', st().estimateNumber === '' && payload().estimateNumber === null);

  await V2.finalize('retail-quote');
  const first = printed();
  ok('the first preview makes one', /^NBD-V2-\d+$/.test(first) && st().estimateNumber === first, first);
  await V2.finalize('retail-quote');
  ok('the next preview has the same number', printed() === first, [first, printed()]);
  V2.addCustomLine({ desc: 'Haul away', amount: '75' });
  await V2.finalize('insurance-scope');
  ok('…and so does another copy after a change', printed() === first && opened.length === 3, [printed(), opened.length]);
  ok('it is saved with the estimate, where search, export and the customer page read it', payload().estimateNumber === first);

  const doc = Object.assign({ id: 'abcdef1234567890' }, payload());
  const reopen = (d) => { W._estimates = [copy(d)]; return V2._test.rehydrateFromSaved(d.id) !== false; };
  ok('control: it reopens', reopen(doc));
  await V2.finalize('retail-quote');
  ok('reopened: the same number', printed() === first && payload().estimateNumber === first, printed());

  const old = Object.assign({}, doc); delete old.estimateNumber;
  ok('control: one saved before this reopens', reopen(old));
  await V2.finalize('retail-quote');
  await V2.finalize('retail-quote');
  ok('one saved before this goes by its id, as its contract and customer PDF do, every time', printed() === 'ABCDEF12', printed());
  const PDF = require('../docs/pro/js/customer-estimate-pdf.js');
  ok('the customer page\'s PDF has the same number, for the new and the old', PDF.numberOf(doc) === first && PDF.numberOf(old) === 'ABCDEF12', [PDF.numberOf(doc), PDF.numberOf(old)]);

  reopen(doc);
  V2.startCopy();
  ok('a copy starts with no number of its own', st().estimateNumber === '');
  await V2.finalize('retail-quote');
  ok('…and gets a new one', /^NBD-V2-\d+$/.test(printed()) && printed() !== first, printed());

  // The real Save, onto a stubbed database.
  V2.startCopy();
  await V2.save();
  const kept = saved[saved.length - 1];
  ok('Save writes a number even when nothing was previewed', !!kept && /^NBD-V2-\d+$/.test(kept.estimateNumber) && kept.estimateNumber === st().estimateNumber, kept && kept.estimateNumber);
  await V2.finalize('retail-quote');
  ok('a preview after a save prints it, and is not unsaved work', printed() === kept.estimateNumber && V2._test.isDirty() === false, [printed(), V2._test.isDirty()]);

  const env = K.read('functions/esign-envelope.js');
  const expr = /estimateNumber: ([^\n]+),\n/.exec(env)[1];
  const make = (est, estimateId) => require('vm').runInNewContext(expr, { est, estimateId });
  ok('the signing contract prints the estimate\'s own number', make({ estimateNumber: first }, 'abcdef1234567890') === first);
  ok('…a Quick Quote keeps its own, and an older estimate its id', make({ type: 'quick_quote', quickQuote: { number: 'QQ-1' }, estimateNumber: 'x' }, 'a') === 'QQ-1' && make({}, 'abcdef1234567890') === 'abcdef12');
  t.done();
})();

/**
 * old-estimates-read-only-2026-12-29.test.js: a saved estimate in the old format opens to read and print, with the
 * price it was saved with, and cannot be edited or priced again (flag oldEstimatesReadOnly, off). The real
 * dashboard-widgets.js, estimates.js and old-estimate-view.js run together on the repo's small DOM.
 *
 * What matters most: the saved total is the one shown and printed even though today's rates would give another; no path
 * writes the old document; a new estimate carries the customer and nothing priced; with the flag off nothing changes.
 *
 * Rates, names and figures are made up. Run: node tests/old-estimates-read-only-2026-12-29.test.js
 */
'use strict';
const vm = require('vm');
const { read, suite, makeDom, fire } = require('./lib/src-kit');
const { ok, section, done } = suite('Old estimates: read and print');
const V = require('../docs/pro/js/old-estimate-view.js');

const CLASSIC = { id: 'old1', builder: 'classic', leadId: 'lead1', addr: '1 Sample St', owner: 'Pat Example', parcel: 'P-1', yr: '1990', roofType: 'Gable', pitch: '8/12', wf: 1.17, raw: 2000, sq: 28.13,
  mode: 'cash', county: 'Hamilton', tier: 'better', tierName: 'Better', subtotal: 9000, taxRate: 0.07, taxAmount: 630, grandTotal: 9650, version: 2,
  rows: [{ code: 'RFG', desc: 'Shingles <b>', qty: '28 SQ', rate: '$300', total: 8400 }, { code: 'RDG', desc: 'Ridge', qty: '60 LF', rate: '$10', total: 600 }],
  deposit: { pct: 50, amount: 4825, remainder: 4825 }, depositPlan: { label: 'Due at Signing', valueText: '$4,825.00', summary: 'Half at signing.' }, createdAt: { seconds: Date.UTC(2026, 4, 12, 16) / 1000 } };
const PRE = { id: 'old2', addr: '2 Sample St', sq: 20, raw: 1500, tier: 'good', grandTotal: 5000, rows: [{ code: 'A', desc: 'Roof', qty: '20 SQ', rate: '$100', total: 2000 }], createdAt: '2026-03-02T12:00:00Z' };
const SAMPLE = { id: 'old3', address: '3 Sample St', owner: 'Demo Owner', package: 'Best', total: 700, lineItems: [{ desc: 'Shingles', qty: 5, unit: 'SQ', price: 100, ext: 500 }, { desc: 'Tear-off', qty: 1, unit: 'EA' }] };
const LOGGED = { id: 'log1', amount: 1234.5, grandTotal: 1234.5, type: 'Good', title: 'Good Estimate' };
const V2 = { id: 'new1', builder: 'v2', estimateVersion: 'v2', grandTotal: 100, rows: [{ desc: 'x', total: 100 }] };
const TPL = { id: 'tpl1', builder: 'template', estimateVersion: 'v2', grandTotal: 100, rows: [] };

const fields = (h) => (h.match(/id="(est[A-Za-z]+|ins[A-Za-z]+)"/g) || []);
function page(o) {
  const { document, El } = makeDom(), toasts = [], opened = [], saves = [], printed = [], loads = [], frames = [], dup = [];
  const dash = read('docs/pro/dashboard.html'), at = dash.indexOf('<div id="est-builder"');
  const ids = Array.from(new Set(fields(dash.slice(at, dash.indexOf('</template>', at))).map((m) => m.slice(4, -1))));
  document.body.innerHTML = '<div id="est-list"></div><div id="est-builder" class="view-scroll"><div id="estBuilderTitle">New Estimate</div><div id="estStep4"><button data-fn="saveEstimate"></button><button data-fn="exportEstimate"></button><div id="estReviewBody"></div></div></div>'
    + ids.filter((i) => !/^est(Step4|ReviewBody|BuilderTitle)$/.test(i)).map((i) => '<input id="' + i + '">').join('') + '<div id="estListWrap"></div>';
  El.prototype.options = [];
  Object.defineProperty(El.prototype, 'dataset', { get() { const a = this.attrs; return new Proxy({}, { get: (t, k) => a['data-' + String(k).replace(/[A-Z]/g, (c) => '-' + c.toLowerCase())] }); } });
  const w = {
    document, console: { log() {}, warn() {}, error() {} }, _estimates: JSON.parse(JSON.stringify(o.ests || [CLASSIC, PRE, SAMPLE, LOGGED, V2, TPL])), _leads: [{ id: 'lead1', firstName: 'Pat', lastName: 'Example' }], _user: { uid: 'u' },
    NBDFlags: { on: o.on !== false, enabled(n) { return n === 'oldEstimatesReadOnly' && this.on; } }, addEventListener() {}, requestAnimationFrame: (f) => frames.push(f), setTimeout: () => 0,
    showToast: (m) => toasts.push(m), openEstimateV2Builder: (x) => opened.push(x), _saveEstimate: async (d) => { saves.push(d); return 'x'; }, _duplicateEstimate: async (id) => { dup.push(id); return null; },
    NBDDocViewer: { open: (x) => printed.push(x) }, NBDRole: { guard: () => !o.viewer }, URLSearchParams, location: {}, localStorage: { getItem: () => null, setItem() {} }, goTo() {},
    ScriptLoader: { loadBundle: async (n) => { loads.push(n); }, load: async (s) => { loads.push(s); if (/old-estimate-view/.test(s) && !o.offline) vm.runInContext(read('docs/pro/js/old-estimate-view.js'), ctx); } },
    R: { deckPct: 0 }, nbdConfirm: async () => false,
  };
  w.window = w;
  const ctx = vm.createContext(w);
  vm.runInContext('let estCurrentStep=0, selectedTier=null, estData={};', ctx);
  ['docs/pro/js/estimate-config.js', 'docs/pro/js/estimates.js', 'docs/pro/js/estimate-crm-ops.js', 'docs/pro/js/dashboard-widgets.js'].forEach((f) => vm.runInContext(read(f), ctx));
  const settle = async () => { await new Promise((r) => setTimeout(r, 5)); while (frames.length) frames.shift()(); };
  return { w, document, toasts, opened, saves, printed, loads, dup, settle, body: () => document.getElementById('estReviewBody').textContent, html: () => document.getElementById('estReviewBody').innerHTML,
    locked: () => document.getElementById('est-builder').classList.contains('est-readonly'), state: () => vm.runInContext('({ d: estData, t: selectedTier, s: estCurrentStep })', ctx) };
}

(async () => {
  section('what was saved, read back');
  {
    const d = V.saved(CLASSIC, 9650);
    ok('the PDF rows, tax and total come from the document', d.grandTotal === 9650 && d.rows.length === 2 && d.rows[0].total === 8400 && d.taxAmount === 630 && d.pl === '8/12' && d.readOnly.restLabel === 'Rounding');
    ok('a job minimum is named only when the saved subtotal and tax show one', V.saved(Object.assign({}, CLASSIC, { grandTotal: 12000 }), 12000).readOnly.restLabel === 'Minimum job charge adjustment' && V.saved(PRE, 5000).readOnly.restLabel === 'Adjustment');
    const s = V.saved(SAMPLE, 700);
    ok('the oldest line shape reads too; a line saved with no price stays without one', s.rows[0].total === 500 && s.rows[0].qty === '5 SQ' && s.rows[1].total === null && s.addr === '3 Sample St' && s.tierName === 'Best');
    ok('nothing saved means nothing made up', V.saved({}, 0).sq === null && V.saved({}, 0).deposit === null && V.saved({}, 0).rows.length === 0 && V.saved({ builder: 'classic' }, 0).readOnly.on === null);
  }

  section('opening one with the switch on');
  const p = page({});
  p.w.viewEstimate('old1'); p.document.getElementById('estBuilderTitle').textContent = 'Edit Estimate'; await p.settle();
  ok('it shows the saved total and lines, not today\'s price', /\$9,650\.00/.test(p.body()) && /\$8,400\.00/.test(p.body()) && /Sales tax — Hamilton County \(7\.00%\)/.test(p.body()), p.body());
  ok('it says what this is, with the saved date', /old format/.test(p.body()) && /saved on May 12, 2026/.test(p.body()) && p.document.getElementById('estBuilderTitle').textContent === 'Old estimate');
  ok('deposit as saved', /\$4,825\.00 \(50%\)/.test(p.body()) && /Half at signing/.test(p.body()));
  ok('typed text stays text', p.html().indexOf('Shingles &lt;b') !== -1);
  ok('no box to type in and no revision or internal view', !/<input|createEstimateRevision|toggleInternalView|setDepositOverride/.test(p.html()));
  ok('the steps, presets and Save are out of sight', p.locked() && ['.est-steps', '#estPreset', '[data-fn="saveEstimate"]', '[data-fn="estBack"]'].every((s) => read('docs/pro/css/old-estimate-view.css').indexOf('#est-builder.est-readonly ' + s) !== -1));
  ok('no id is left for a save to land on', p.w._editingEstimateId === null);
  await p.w.saveEstimate();
  ok('Save, reached any other way, writes nothing', p.saves.length === 0);

  await p.w.exportEstimate();
  const pdf = p.printed[0];
  ok('Export PDF prints the saved price, lines and date', /\$9,650\.00/.test(pdf.html) && /\$8,400\.00/.test(pdf.html) && /May 12, 2026/.test(pdf.html) && /Rounding<\/td>/.test(pdf.html), pdf && pdf.html.slice(-900));
  ok('the printed lines add up to the printed total', (() => { const n = (pdf.html.match(/total-cell">\$([\d,.]+)/g) || []).map((x) => Number(x.replace(/[^\d.]/g, ''))); return Math.round(n.reduce((a, b) => a + b, 0) * 100) === 965000; })());
  ok('the viewer has no way to save it back', pdf.onSave === null && pdf.onFile === true);
  ok('the package name is the one customers see today, as before', /est-type">Preferred</.test(pdf.html));

  fire({ document: p.document }, p.document.querySelector('[data-old-est="new"]'), 'click');
  ok('Make a new estimate: the current builder, that customer, and nothing priced', JSON.stringify(p.opened) === '[{"leadId":"lead1","address":"1 Sample St"}]', JSON.stringify(p.opened));
  ok('the old one is put away and the page is unlocked', !p.locked() && p.w._estLinkedLeadId === null && Object.keys(p.state().d).length === 0 && p.document.getElementById('est-builder').style.display === 'none');
  ok('nothing was written to the old one', p.saves.length === 0 && JSON.stringify(p.w._estimates[0]) === JSON.stringify(CLASSIC));

  section('the other shapes');
  {
    const q = page({});
    q.w.viewEstimate('old2'); await q.settle();
    ok('one from before the format stamp opens the same way', q.locked() && /\$5,000\.00/.test(q.body()) && !/Deposit/.test(q.body()));
    await q.w.exportEstimate();
    ok('what its lines do not explain is only called an adjustment', /Adjustment<\/td>/.test(q.printed[0].html) && !/Minimum job charge/.test(q.printed[0].html));
    q.w.viewEstimate('old3'); await q.settle(); await q.w.exportEstimate();
    ok('a sign-up sample opens and prints, with a blank where no price was saved', /\$700\.00/.test(q.body()) && /Tear-off<\/td><td>1 EA<\/td><td><\/td><td class="total-cell"><\/td>/.test(q.printed[1].html), q.printed[1].html.slice(-900));
    const n = q.opened.length;
    q.w.viewEstimate('new1'); q.w.viewEstimate('tpl1');
    ok('current and template estimates still open in the builder', JSON.stringify(q.opened.slice(n)) === '[{"estimateId":"new1"},{"estimateId":"tpl1"}]');
    q.w.viewEstimate('log1');
    ok('an amount-only one still opens its amount sheet', !!q.document.getElementById('logged-est-editor'));
    await q.w.duplicateEstimateAction('old1');
    ok('Duplicate on an old one makes no copy and opens it instead', !q.dup.length && /can't be copied/.test(q.toasts.join()) && /9,650/.test(q.body()));
    await q.w.duplicateEstimateAction('new1');
    ok('Duplicate on a current one works as before', q.dup.join() === 'new1');
    q.w.renderEstimatesList(q.w._estimates);
    const words = q.document.querySelectorAll('[data-act="open"]').map((b) => b.textContent.replace(/[^A-Za-z]/g, ''));
    ok('the list says Open, not Edit, on old ones only', words.join() === 'Open,Open,Open,Edit,Edit,Edit', words.join());
  }
  {
    const q = page({ offline: true });
    q.w.viewEstimate('old1'); await q.settle();
    ok('the reader did not arrive: a word, never the old editor', /could not be opened/.test(q.toasts.join()) && !q.w._editingEstimateId && q.body() === '');
    const r = page({ viewer: true });
    r.w.viewEstimate('old1'); await r.settle();
    fire({ document: r.document }, r.document.querySelector('[data-old-est="new"]'), 'click');
    ok('a look-only login can read it but not start a new one', /9,650/.test(r.body()) && !r.opened.length);
  }

  section('the switch off, and the switch arriving late');
  {
    const q = page({ on: false });
    q.w.viewEstimate('old1'); await q.settle();
    ok('off: the old builder opens to edit, as today, and nothing new is fetched', q.w._editingEstimateId === 'old1' && !q.locked() && !q.loads.length && /setDepositOverride/.test(q.html()));
    ok('off: the list still says Edit', (q.w.renderEstimatesList(q.w._estimates), !q.document.querySelectorAll('[data-act="open"]').some((b) => b.textContent === 'Open')));
    q.w.NBDFlags.on = true;
    await q.w.saveEstimate(); q.w.createEstimateRevision();
    ok('opened to edit before the switch was known: Save and Create Revision refuse', !q.saves.length && q.w._editingEstimateId === 'old1' && /can be read and printed but not changed/.test(q.toasts.join()));
    q.w.NBDFlags.on = false;
    await q.w.saveEstimate();
    ok('and with it off, Save works as today', q.saves.length === 1 && q.saves[0].builder === 'classic');
  }
  done();
  process.exit(process.exitCode || 0);
})().catch((e) => { console.error(e); process.exit(1); });

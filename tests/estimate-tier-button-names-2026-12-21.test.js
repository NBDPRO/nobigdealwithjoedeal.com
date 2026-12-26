// J-006 SWP-016 (Joe, 2026-12-22: "Yes to both"): one set of tier names
// everywhere, the names the homeowner reads. NBD: Economy / Standard /
// Preferred / Elite / Beyond; another company: its own customer labels.
// Labels only: tier keys and stored values (Good/Better/Best) stay.
'use strict';
const vm = require('vm');
const K = require('./lib/src-kit');
const t = K.suite('Tier names match the homeowner view everywhere (SWP-016)');

const SRC = K.read('docs/pro/js/estimate-v2-ui.js');
const fnLabel = K.sliceFn(SRC, '_v2TierLabel', { unique: true });
const fnBtn = K.sliceFn(SRC, '_v2TierButtonLabel', { unique: true });
t.ok('both builder helpers exist once', !!fnLabel && !!fnBtn);

function world(labels) {
  const window = labels ? { NBD_ESTIMATE_CONFIG: { tierLabel: (k) => labels[k] } } : {};
  const ctx = vm.createContext({ window });
  vm.runInContext(fnLabel + '\n' + fnBtn + '\nthis.btn = _v2TierButtonLabel;', ctx);
  return ctx.btn;
}
const nbd = world(null);
t.ok('builder buttons: Economy / Standard / Preferred / Elite / Beyond for NBD',
  ['economy', 'good', 'better', 'best', 'beyond'].map((k) => nbd(k, k)).join('/') === 'Economy/Standard/Preferred/Elite/Beyond');
const other = world({ good: 'Silver <b>', better: 'Gold', best: 'Best', beyond: 'Premium' });
t.ok("builder buttons: another company's own label, escaped", other('good', 'Good') === 'Silver &lt;b&gt;' && other('beyond', 'Beyond') === 'Premium');
// The live label objects (job templates, price offers, product library) read the config each time.
for (const [file, name] of [['docs/pro/js/job-templates-ui.js', 'TIER_LABELS'], ['docs/pro/js/price-offers-ui.js', 'TIER_WORDS'], ['docs/pro/js/product-library.js', 'TIER_LABELS']]) {
  const src = K.read(file);
  const m = src.match(new RegExp('(?:var|const) ' + name + ' = (\\(function \\(\\) \\{[\\s\\S]*?\\}\\)\\(\\));'));
  let ok = false, detail = '';
  if (m) {
    const win = {};
    const o = vm.runInContext(m[1], vm.createContext({ window: win }));
    const before = o.good;
    win.NBD_ESTIMATE_CONFIG = { tierLabel: (k) => ({ good: 'Silver' })[k] };
    ok = before === 'Standard' && o.better === 'Preferred' && o.best === 'Elite' && o.good === 'Silver' && Object.keys(o).includes('good');
    detail = before + '/' + o.good;
  }
  t.ok(file.split('/').pop() + ': ' + name + ' shows Standard / Preferred / Elite, and a company label once the config loads', ok, detail);
}

// No Good/Better/Best label is left on the screens NBD uses (parsed, not text-matched).
const D = K.parseTags(K.read('docs/pro/dashboard.html'));
const labelFor = (id) => { const i = D.byId(id); const l = i && i.parent && i.parent.$('label'); return l ? l.text : null; };
t.ok('Settings > Estimates: Standard / Preferred / Elite rate and cost labels',
  labelFor('v2rateGood') === 'Standard Tier ($/SQ)' && labelFor('v2rateBest') === 'Elite Tier ($/SQ)' && labelFor('v2costBetter') === 'Preferred Cost ($/SQ)',
  [labelFor('v2rateGood'), labelFor('v2costBetter')].join(' | '));
const sel = K.parseTags(K.read('docs/pro/customer.html')).byId('estimateType');
const opts = sel ? sel.$$('option') : [];
t.ok('Log an estimate: stored values stay Good/Better/Best, the text reads Standard/Preferred/Elite, and a flat-price job can have no package',
  opts.map((o) => o.attrs.value + '=' + o.text.trim()).join(',') === '=No package,Good=Standard,Better=Preferred,Best=Elite', opts.map((o) => o.text).join(','));

t.done();

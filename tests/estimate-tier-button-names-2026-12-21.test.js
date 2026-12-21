// J-006 SWP-016 (Joe, 2026-12-21, option 1): the estimate builder's tier
// buttons show the builder name and, under it, the name the homeowner reads
// ("Good · Standard"). The customer name is the company's own label, so it is
// escaped, and it is left off when it matches the builder name.
'use strict';
const vm = require('vm');
const K = require('./lib/src-kit');
const t = K.suite('Estimate builder tier buttons show both names (SWP-016)');

const SRC = K.read('docs/pro/js/estimate-v2-ui.js');
const fnLabel = K.sliceFn(SRC, '_v2TierLabel', { unique: true });
const fnBtn = K.sliceFn(SRC, '_v2TierButtonLabel', { unique: true });
t.ok('both helpers exist once', !!fnLabel && !!fnBtn);

function world(labels) {
  const window = labels ? { NBD_ESTIMATE_CONFIG: { tierLabel: (k) => labels[k] } } : {};
  const ctx = vm.createContext({ window });
  vm.runInContext(fnLabel + '\n' + fnBtn + '\nthis.btn = _v2TierButtonLabel;', ctx);
  return ctx.btn;
}
const text = (html) => html.replace(/<[^>]+>/g, '');

// NBD's own labels (built-in fallback, no config loaded)
const nbd = world(null);
t.ok('Good shows "Good · Standard"', text(nbd('good', 'Good')) === 'Good · Standard', nbd('good', 'Good'));
t.ok('Better shows "Better · Preferred"', text(nbd('better', 'Better')) === 'Better · Preferred');
t.ok('Best shows "Best · Elite"', text(nbd('best', 'Best')) === 'Best · Elite');
t.ok('Economy and Beyond show one name, since both names match', nbd('economy', 'Economy') === 'Economy' && nbd('beyond', 'Beyond') === 'Beyond');

// Another company's own customer label, escaped
const other = world({ good: 'Silver <b>', best: 'Best' });
t.ok("another company's label shows under its button, escaped", other('good', 'Good').includes('Silver &lt;b&gt;') && !other('good', 'Good').includes('<b>'));
t.ok('a company label equal to the builder name shows once', other('best', 'Best') === 'Best');

// The five buttons use the helper
const tabs = (SRC.match(/<div class="v2-tabs" id="v2tierTabs">[\s\S]*?<\/div>/) || [''])[0];
t.ok('all five tier buttons render through the helper',
  ['economy', 'good', 'better', 'best', 'beyond'].every((k) => tabs.includes("_v2TierButtonLabel('" + k + "'")), tabs.slice(0, 300));

t.done();

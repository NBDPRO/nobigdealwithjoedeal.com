/**
 * tests/dashboard-p2-sweep-2026-12-21.test.js — J-006 sweep, desktop P2s.
 *
 *   SWP-022  Adding "Your PDF Templates" under Contracts recounts the
 *            Contracts and All filter chips, not only the section heading.
 *   SWP-033  With no rep name on the account, the homeowner portal says
 *            "your rep" instead of "Your will see this" / "… with Your".
 *
 * Runs the real code out of document-generator.js and portal.js.
 * Run: node tests/dashboard-p2-sweep-2026-12-21.test.js
 */
'use strict';
const vm = require('vm');
const K = require('./lib/src-kit');

let passed = 0, failed = 0;
function ok(name, cond, d) { if (cond) { passed++; console.log('  ✓ ' + name); } else { failed++; console.log('  ✗ ' + name + (d ? ' — ' + d : '')); } }

console.log('\nSWP-022 — the filter chips count the added row');
{
  const { document } = K.makeDom();
  document.body.innerHTML =
    '<button class="tl-filter-btn" data-arg="all">All <span class="tl-filter-count">3</span></button>'
    + '<button class="tl-filter-btn" data-arg="contracts">Contracts <span class="tl-filter-count">2</span></button>'
    + '<button class="tl-filter-btn" data-arg="marketing">Marketing <span class="tl-filter-count">1</span></button>'
    + '<div id="tlCategories">'
    + '<div class="tl-category" data-cat="contracts"><div class="tl-cat-header"><span class="tl-cat-count">2 docs</span></div><div class="tl-cat-body">'
    + '<div class="tl-doc-row" data-target="contract"></div><div class="tl-doc-row" data-target="work_authorization"></div></div></div>'
    + '<div class="tl-category" data-cat="marketing"><div class="tl-cat-header"><span class="tl-cat-count">1 docs</span></div><div class="tl-cat-body">'
    + '<div class="tl-doc-row" data-target="flyer"></div></div></div></div>';
  const ctx = { document, Array, String }; ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(K.sliceFn(K.read('docs/pro/js/document-generator.js'), '_injectPdfTemplatesRow') + ';window._injectPdfTemplatesRow();window._injectPdfTemplatesRow();', ctx);
  const count = (arg) => document.querySelector('.tl-filter-btn[data-arg="' + arg + '"] .tl-filter-count').textContent;
  ok('the section heading reads 3 docs', document.querySelector('.tl-category[data-cat="contracts"] .tl-cat-count').textContent === '3 docs');
  ok('the Contracts chip agrees (3)', count('contracts') === '3', count('contracts'));
  ok('the All chip counts every row (4)', count('all') === '4', count('all'));
  ok('another category\'s chip is left alone', count('marketing') === '1');
}

console.log('\nSWP-033 — no rep name: "your rep", never "Your"');
{
  const SRC = K.read('docs/pro/js/portal.js');
  const fn = K.sliceFn(SRC, 'repFirst', { unique: true });
  const run = (name, cap) => {
    const ctx = vm.createContext({ String });
    vm.runInContext('var repName = ' + JSON.stringify(name) + ';\n' + fn + '\nthis.out = repFirst(' + (cap ? 'true' : '') + ');', ctx);
    return ctx.out;
  };
  ok('fallback label, mid-sentence: "your rep"', run('Your Rep') === 'your rep');
  ok('fallback label, starting a sentence: "Your rep"', run('Your Rep', true) === 'Your rep');
  ok('a blank name: "your rep"', run('') === 'your rep');
  ok('a real name: the first name', run('Dana Smith') === 'Dana' && run('Dana Smith', true) === 'Dana');
  ok('no sentence in portal.js takes the first word of the label any more', SRC.indexOf("repName.split(' ')[0])") === -1);
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) process.exit(1);

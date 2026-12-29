/**
 * draw-one-builder-2026-12-26.test.js: "Generate Estimate" in the map drawing
 * tool offers ONE builder.
 *
 * It used to offer "Classic builder" beside the Estimate Builder. The Classic
 * form priced a drawn roof from the rates typed in estimates.js, never the
 * company's own prices in Settings, so the same drawing could be quoted at two
 * prices. Joe, 2026-12-26: take the button off.
 *
 * Runs the shipped functions (maps-routing.js) on the shipped measurement
 * engine (draw-geom.js) with a small fake DOM: which buttons the review shows,
 * and what the builder receives when a rep presses the one that is left.
 */
'use strict';
const path = require('path');
const vm = require('vm');
const kit = require('./lib/src-kit');
const G = require(path.join(__dirname, '..', 'docs/pro/js/draw-geom.js'));

let passed = 0, failed = 0;
function ok(name, cond, extra) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (extra !== undefined ? '  got: ' + JSON.stringify(extra) : '')); }
}

function node(tag) {
  return {
    tag, style: {}, dataset: {}, children: [], on: {}, disabled: false, checked: false, textContent: '',
    classList: { add() {}, remove() {} },
    setAttribute() {}, remove() {},
    appendChild(c) { this.children.push(c); return c; },
    addEventListener(t, f) { (this.on[t] = this.on[t] || []).push(f); },
    fire(t) { (this.on[t] || []).forEach((f) => f({})); },
  };
}
const all = (n, out) => { out = out || []; n.children.forEach((c) => { out.push(c); all(c, out); }); return out; };

const src = kit.read('docs/pro/js/maps-routing.js');
const fns = ['_sendToV2', '_openEstimateChooser'].map((n) => kit.sliceFn(src, n, { unique: true }));
ok('the hand-off and the review are in the file', fns.every(Boolean));

// One drawn roof: 24 squares of pitched area, all the line types, a gutter run.
const L = (type, dist, extra) => Object.assign({ type, dist }, extra || {});
function open(totals) {
  const imp = G.estimateImport({
    lines: [L(0, 40), L(2, 12), L(3, 17), L(4, 24), L(5, 80), L(10, 60, { runId: 1 })],
    accessories: [{ type: 'pipe' }, { type: 'pipe' }, { type: 'chimney' }],
    pitchFactor: '1.202', slope: true, totals,
  });
  const body = node('body'), sent = [], remembered = [];
  const ctx = {
    document: {
      body, createElement: node, querySelectorAll: () => [],
      getElementById: (id) => (id === 'drawSearch' ? { value: ' 12 Test Ln ' } : null),
    },
    window: { openEstimateV2Builder: (o) => sent.push(o) },
    setTimeout: () => 0, _rememberImportCounts: (c) => remembered.push(c),
  };
  vm.createContext(ctx);
  vm.runInContext(fns.join('\n') + '\nthis.open = _openEstimateChooser;', ctx);
  ctx.open({ imp, t: { combined: Object.assign({ measured: !totals.estimated }, totals), per: [{ name: 'House', base: totals.base, source: totals.estimated ? 'lines' : 'facets', text: {} }] } });
  const nodes = all(body);
  return { imp, sent, remembered, nodes, buttons: nodes.filter((n) => n.tag === 'button') };
}

console.log('\n1. One builder on the review');
const m = open({ base: 2000, pitched: 2404 });
ok('the buttons are Cancel and the Estimate Builder, nothing else',
  JSON.stringify(m.buttons.map((b) => b.dataset.role)) === JSON.stringify(['est-cancel', 'est-v2']), m.buttons.map((b) => b.dataset.role));
ok('nothing on the review says Classic', !m.nodes.some((n) => /classic/i.test(n.textContent)));
ok('the drawing tool has no path left into the Classic form',
  !/startNewEstimateOriginal|updateEstCalc\(/.test(kit.stripJsComments(src)));

console.log('\n2. The drawn roof opens in the Estimate Builder with its measurements');
const go = m.buttons.find((b) => b.dataset.role === 'est-v2');
ok('the button is ready to press', !go.disabled);
go.fire('click');
ok('one press opens the builder once', m.sent.length === 1, m.sent.length);
const got = (m.sent[0] || {}).importMeasurements || {};
ok('roof area (pitched) arrives', got.rawSqft === 2404, got.rawSqft);
ok('pitch arrives', got.pitch === 8, got.pitch);
ok('ridge and eave arrive', got.ridgeLf === 40 && got.eaveLf === 80, got);
ok('every measurement the engine worked out arrives', JSON.stringify(got) === JSON.stringify(m.imp.v2), got);
ok('gutter feet and markers arrive', got.guttersLf === 60 && got.pipes === 2 && got.chimneys === 1, got);
ok('the address arrives, and it is marked as coming from the drawing', m.sent[0] && m.sent[0].address === '12 Test Ln' && m.sent[0].fromDraw === true, m.sent[0]);
ok('the marker counts are kept for the next drawing', m.remembered.length === 1);

console.log('\n3. A guessed roof area still has to be acknowledged');
const g = open({ base: 2000, pitched: 2404, estimated: true });
const v2 = g.buttons.find((b) => b.dataset.role === 'est-v2');
const tick = g.nodes.find((n) => n.id === 'drawEstAck');
ok('the button waits for the tick', v2.disabled === true && !!tick);
v2.fire('click');
ok('pressing it early sends nothing', g.sent.length === 0);
if (tick) { tick.checked = true; tick.fire('change'); }
v2.fire('click');
ok('ticked, it opens the builder', g.sent.length === 1);

console.log('\nDRAW ONE BUILDER: ' + passed + ' passed, ' + failed + ' failed');
if (failed) process.exit(1);

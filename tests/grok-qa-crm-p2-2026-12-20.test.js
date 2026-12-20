/**
 * tests/grok-qa-crm-p2-2026-12-20.test.js
 *
 * Grok's Dec 20 2026 CRM polish items (J-037), Drawing tool:
 *   - closing an outline whose last corner sat on the first printed a
 *     "Eave #2 — 0.0 ft" line on the Measurement Report;
 *   - imagery filled half the canvas until the window was resized.
 * Run: node tests/grok-qa-crm-p2-2026-12-20.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
let passed = 0, failed = 0;
function ok(name, cond) { if (cond) { passed++; console.log('  ✓ ' + name); } else { failed++; console.log('  ✗ ' + name); } }
const MR = fs.readFileSync(path.join(__dirname, '..', 'docs/pro/js/maps-routing.js'), 'utf8');

const choose = MR.slice(MR.indexOf('function perimChooseType('), MR.indexOf('function addPerimSegment('));
ok('a zero-length closing edge is not drawn', /if \(!\(closing && hav\(p1, p2\) < 0\.5\)\) addPerimSegment\(p1, p2, subtype, pendDot\);/.test(choose));
ok('every other edge is still drawn (the guard is closing-only)', !/if \(!\(hav\(p1, p2\)/.test(choose));
ok('the facet still closes from its corners', /_addFacet\(\{\s*points:\[\.\.\.perimPoints\]/.test(choose));
ok('the Measurement Report leaves sub-half-foot lines out', /const lines=drawnLines\.filter\(l=>!\(Number\(l\.dist\)<0\.5\)\);/.test(MR));
ok('the draw map follows its container size and keeps its centre (ResizeObserver → invalidateSize(), no pan:false)', /new ResizeObserver\([\s\S]{0,200}drawMap\.invalidateSize\(\)[\s\S]{0,40}\.observe\(_dmEl\)/.test(MR) && !/invalidateSize\(\{ pan: false \}\)/.test(MR));
// The maps-routing.js ?v= bump is covered by asset-version-consistency-2026-11-14.

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);

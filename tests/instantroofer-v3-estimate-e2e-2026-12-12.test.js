/**
 * tests/instantroofer-v3-estimate-e2e-2026-12-12.test.js — one AI measure, end
 * to end, from the Instant Roofer v3 reply to the estimate's line quantities.
 *
 * WHY THIS EXISTS
 * ───────────────
 * Since 2026-12-12 a plain AI measure calls Measurement API v3, which returns
 * eave / rake / ridge / hip / valley lengths. Those lengths drive starter, drip
 * edge, ridge cap, hip cap, valley, ridge vent and the ice & water eave band.
 * Before v3 the rep typed them by hand after every measure. This suite runs the
 * whole chain with no network and no emulator:
 *
 *   1. requestInstantRoofer (functions/integrations/measurement.js) against a
 *      fake fetch that returns a v3 reply shaped like the published field
 *      reference (instantroofer.com/api-instruction, read 2026-12-12);
 *   2. the result goes through the V2 builder's REAL applyMeasurementResult,
 *      sliced out of docs/pro/js/estimate-v2-ui.js and run in a vm;
 *   3. the builder state goes through the REAL estimate engine
 *      (docs/pro/js/estimate-logic-engine.js) buildContext + calcQuantity.
 *
 * It pins two things: medium/high lengths reach the priced lines, and a
 * low-confidence length does NOT (the rep's own value, here 0, stands).
 * Run: node tests/instantroofer-v3-estimate-e2e-2026-12-12.test.js
 */
'use strict';

const path = require('path');
const fs = require('fs');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

let passed = 0, failed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail ? ' — ' + detail : '')); }
}
function section(t) { console.log('\n' + t); }

function sliceFn(src, name) {
  const start = src.indexOf('function ' + name + '(');
  if (start === -1) return null;
  let depth = 0;
  const i = src.indexOf('{', start);
  for (let j = i; j < src.length; j++) {
    if (src[j] === '{') depth++;
    else if (src[j] === '}') { depth--; if (depth === 0) return src.slice(start, j + 1); }
  }
  return null;
}

// ── the v3 reply (keys and types per the published reference; values illustrative)
const V3_REPLY = {
  version: 'v3',
  coordinates: { latitude: 39.1, longitude: -84.5 },
  confidence: { band: 'high' },
  measurements: {
    sqft: { aerial: 2100, measured: 2350, shingle: 2350, flat: 0, suggested: 2610 },
    squares: 26.1, pitch: '6/12', complexity: 1, wastePercent: 11, perimeter: 210, facets: 4,
    confidence: 'high',
    roofHeight: { averageFt: 18, lowestFt: 10, highestFt: 24, confidence: 'medium' },
    stories: { count: 2, confidence: 'medium' },
    edges: {
      eaves: { lengthFt: 142, confidence: 'high' },
      rakes: { lengthFt: 68, confidence: 'medium' },
      ridges: { lengthFt: 48, confidence: 'high' },
      hips: { lengthFt: 22, confidence: 'low' },      // held back: rep enters it
      valleys: { lengthFt: 16, confidence: 'medium' },
      headwalls: { lengthFt: 6, confidence: 'low' },
      sidewalls: { lengthFt: null, confidence: null }
    },
    dripEdge: { lengthFt: 210 }
  }
};

const FUNCTIONS = path.join(ROOT, 'functions');
let M = null, loadError = null;
try { M = require(path.join(FUNCTIONS, 'integrations', 'measurement.js')); } catch (e) { loadError = e; }

section('setup');
ok('measurement.js loads', !loadError, loadError && loadError.message);
const UI = read('docs/pro/js/estimate-v2-ui.js');
const applySrc = sliceFn(UI, 'applyMeasurementResult');
const numOrSrc = ['numOr', '_syncWaste', '_dumpsterSize', '_syncDumpster'].map((n) => sliceFn(UI, n)).join('\n');
ok('the builder\'s applyMeasurementResult and numOr were found', !!applySrc && !!numOrSrc);

const engineWin = { console: { log() {}, warn() {} } };
engineWin.window = engineWin;
vm.createContext(engineWin);
vm.runInContext(read('docs/pro/js/estimate-logic-engine.js'), engineWin);
const EL = engineWin.EstimateLogic;
ok('the estimate engine loads', !!(EL && EL.buildContext && EL.calcQuantity));

function applyToBuilder(m) {
  const state = { measurements: { rawSqft: 0, stories: 1, ridgeLf: 0, eaveLf: 0, hipLf: 0, valleyLf: 0, rakeLf: 0 }, passThru: [], _reopenedClean: false };
  const sandbox = { state, window: {}, console, _mf: () => null, _stampSource() {}, syncMeasurementInputs() {}, render() {} };   // switch measureOneFormat off
  vm.createContext(sandbox);
  vm.runInContext(numOrSrc + '\n' + applySrc + '\napplyMeasurementResult(__m, {});', Object.assign(sandbox, { __m: m }));
  return state.measurements;
}

const LINES = [
  ['Starter strip (lf)', 'eaveLf'],
  ['Drip edge (lf)', 'eaveLf + rakeLf'],
  ['Ridge cap (lf)', 'ridgeLf'],
  ['Hip cap (lf)', 'hipLf'],
  ['Valley (lf)', 'valleyLf'],
  ['Ridge vent RFG RIDG-VNT (lf)', 'ridgeLf'],
  ['Ice & water RFG IWS (sq)', 'max(sq * 0.10, eaveLf * 3 / 100)']
];

(async function main() {
  if (!M || !M._test || !applySrc || !EL) return finish();
  const calls = [];
  process.env.INSTANTROOFER_API_KEY = 'test-key-e2e';
  delete process.env.INSTANTROOFER_API_VERSION;
  const fetchImpl = async (url, opts) => {
    calls.push({ url, opts });
    return { ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(V3_REPLY)), text: async () => JSON.stringify(V3_REPLY) };
  };

  section('1. server: one AI measure goes to v3');
  const r = await M._test.requestInstantRoofer({ lat: 39.1, lng: -84.5 }, { fetchImpl });
  ok('one call, to the v3 endpoint, with the satellite photo turned off',
    calls.length === 1 && calls[0].url === 'https://v5.instantroofer.com/v3' && JSON.parse(calls[0].opts.body).imagery.satellite === false);
  ok('the result is a ready AI measure tagged v3', r && r.ok && r.apiVersion === 'v3', JSON.stringify(r && r.reason));
  const m = r.measurements || {};
  ok('server keeps hip out of the LF fields (low confidence) and lists it', m.hipLf === null && (m.edgesHeldLow || []).includes('hips'));

  section('2. builder: the lengths land in the estimate inputs');
  const st = applyToBuilder(m);
  ok('area, pitch and storeys fill', st.rawSqft === 2350 && st.pitch === 6 && st.stories === 2, JSON.stringify(st));
  ok('eave 142, rake 68, ridge 48, valley 16 fill', st.eaveLf === 142 && st.rakeLf === 68 && st.ridgeLf === 48 && st.valleyLf === 16, JSON.stringify(st));
  ok('hip stays at the rep\'s value (0), not the low-confidence 22', st.hipLf === 0);

  section('3. engine: what each priced line now comes to');
  const ctx = EL.buildContext(Object.assign({}, st, { waste: 1 + (m.wastePct || 17) / 100 }));
  const before = EL.buildContext({ rawSqft: 2350, pitch: 6, stories: 2, waste: 1 + (m.wastePct || 17) / 100 });
  const rows = LINES.map(([label, f]) => [label, EL.calcQuantity(f, before), EL.calcQuantity(f, ctx)]);
  console.log('\n    line                              before v3   with v3');
  rows.forEach(([l, b, a]) => console.log('    ' + l.padEnd(34) + String(Math.round(b * 100) / 100).padStart(9) + String(Math.round(a * 100) / 100).padStart(10)));
  const q = Object.fromEntries(rows.map(([l, , a]) => [l, a]));
  ok('starter = eave length', q['Starter strip (lf)'] === 142);
  ok('drip edge = eave + rake', q['Drip edge (lf)'] === 210);
  ok('ridge cap and ridge vent = ridge length', q['Ridge cap (lf)'] === 48 && q['Ridge vent RFG RIDG-VNT (lf)'] === 48);
  ok('valley = valley length', q['Valley (lf)'] === 16);
  ok('hip cap stays 0 until the rep enters it', q['Hip cap (lf)'] === 0);
  ok('before v3 every length-driven line was 0', rows.slice(0, 6).every(([, b]) => b === 0));
  finish();
})().catch((e) => { failed++; fails.push('threw: ' + e.message); finish(); });

function finish() {
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('FAILED:\n - ' + fails.join('\n - ')); process.exit(1); }
}

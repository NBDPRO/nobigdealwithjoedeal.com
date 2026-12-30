/**
 * J-111 (Joe, 2026-12-29): NBD's job stage "Inspected" reads "Roof Check Done".
 * Words only: the stored stage stays `inspected` and other companies keep theirs.
 * The contract and warranty wording is its own draft, held for the attorney.
 */
'use strict';
const path = require('path'), fs = require('fs'), vm = require('vm');
const { pathToFileURL } = require('url');
const ROOT = path.join(__dirname, '..');
let passed = 0, failed = 0;
const ok = (n, c, x) => { if (c) { passed++; console.log('  ✓ ' + n); } else { failed++; console.log('  ✗ ' + n + (x === undefined ? '' : '  → ' + JSON.stringify(x))); } };
const NBD = require('../functions/zelle-contact').NBD_OWNER_UID;

(async () => {
  console.log('stages');
  const C = await import(pathToFileURL(path.join(ROOT, 'docs/pro/js/crm-stages.js')).href);
  const as = (nbd, fn) => { global.window = { _isNbdPlatformTenant: () => nbd }; try { return fn(); } finally { delete global.window; } };
  ok('NBD reads "Roof Check Done"', as(true, () => C.stageLabel('inspected')) === 'Roof Check Done' && as(true, () => C.resolvePipelineConfig(null).stageMeta.inspected.label) === 'Roof Check Done');
  ok('another company still reads "Inspected"', as(false, () => C.stageLabel('inspected')) === 'Inspected' && as(false, () => C.resolvePipelineConfig(null).stageMeta.inspected.label) === 'Inspected');
  ok("a company's own label wins, NBD's included", as(true, () => C.resolvePipelineConfig({ stages: { inspected: { label: 'Looked at' } } }).stageMeta.inspected.label) === 'Looked at');
  ok('old jobs and the new words land on the same stored stage', ['inspected', 'Inspected', 'Roof Check Done', 'roof check done'].every((s) => C.normalizeStage(s) === 'inspected'));
  ok('the shared table was not changed by reading it', C.STAGE_META.inspected.label === 'Inspected');

  console.log('server');
  const L = require('../functions/job-spine-logic');
  const t = (n) => L.stageEntryTask('inspected', null, '2026-12-30', n);
  ok('the follow-up task keeps its id and names the stage as the board does', t(true).id === t(false).id && /"Roof Check Done"/.test(t(true).doc.notes) && /"Inspected"/.test(t(false).doc.notes), t(true));
  ok('timeline note', /"Roof Check Done"/.test(L.moveNoteText('inspected', 'inspected', '', true)) && /"Inspected"/.test(L.moveNoteText('inspected', 'inspected', '')));
  ok('the server places the new words too', L.LEGACY_MAP['Roof Check Done'] === 'inspected');
  const B = require('../functions/call-brief-logic');
  const lab = (p, n) => B.tenantStages(p, n).find((s) => s.key === 'inspected').label;
  ok('call brief: same label as the board', lab(null, true) === 'Roof Check Done' && lab(null, false) === 'Inspected' && lab({ stages: { inspected: { label: 'X' } } }, true) === 'X');

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });

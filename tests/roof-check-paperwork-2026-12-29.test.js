/**
 * J-111, second part (Joe, 2026-12-29: "Draft it"): NBD's yearly visit and its
 * job stage read "Roof Check" in contracts, warranties and the pipeline.
 * Words only: the stored stage stays `inspected`, other companies keep the
 * generic words, siding keeps "inspection", consent wording is untouched.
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
  const act = (nbd) => as(nbd, () => C.actionsForStage('contacted', null).find((a) => a.id === 'sched_inspect').label);
  ok('next action: "Schedule Roof Check" for NBD, unchanged for others', act(true) === 'Schedule Roof Check' && act(false) === 'Schedule Inspection');
  ok('the shared tables were not changed by reading them', C.STAGE_META.inspected.label === 'Inspected' && C.STAGE_ACTIONS.contacted[0].label === 'Schedule Inspection');

  console.log('server');
  const L = require('../functions/job-spine-logic');
  const t = L.stageEntryTask('contacted', null, '2026-12-30', true), t0 = L.stageEntryTask('contacted', null, '2026-12-30');
  ok('the task keeps its id, so a client move and a server move still make one task', t.id === t0.id && t.id === 'stage-contacted-sched_inspect');
  ok('its words follow the company', t.doc.title === 'Schedule Roof Check' && t0.doc.title === 'Schedule Inspection', [t.doc.title, t0.doc.title]);
  ok('timeline note', /"Roof Check Done"/.test(L.moveNoteText('inspected', 'inspected', '', true)) && /"Inspected"/.test(L.moveNoteText('inspected', 'inspected', '')));
  ok('the server places the new words too', L.LEGACY_MAP['Roof Check Done'] === 'inspected');
  const B = require('../functions/call-brief-logic');
  const lab = (p, n) => B.tenantStages(p, n).find((s) => s.key === 'inspected').label;
  ok('call brief: same label as the board', lab(null, true) === 'Roof Check Done' && lab(null, false) === 'Inspected' && lab({ stages: { inspected: { label: 'X' } } }, true) === 'X');

  console.log("the customer's page");
  const HP = require('../functions/homeowner-progress');
  const p = HP.resolveHomeownerProgress({ stage: 'contacted' }, { invoices: [], repName: 'Joe', isNbd: true }), p0 = HP.resolveHomeownerProgress({ stage: 'contacted' }, { invoices: [], repName: 'Joe' });
  ok('first step', p.currentLabel === 'Roof Check' && p.steps[0].label === 'Roof Check' && p.currentKey === 'inspection' && p0.currentLabel === 'Inspection', [p.currentLabel, p0.currentLabel]);
  ok('booking button', HP.uiCopyFor(true).bookLink === 'Pick your Roof Check time' && HP.uiCopyFor(false).bookLink === 'Pick your inspection time');

  console.log('warranties');
  const load = (nbd, saved) => {
    const w = { _userClaims: { companyId: nbd ? NBD : 'co_other' }, _isNbdPlatformTenant: () => nbd, addEventListener() {} };
    if (saved) w._companyProfile = { businessRules: { tiers: { warranty: saved } } };
    const sb = { window: w, console, globalThis: w }; vm.createContext(sb);
    for (const f of ['estimate-config.js', 'tenant-rules.js']) vm.runInContext(fs.readFileSync(path.join(ROOT, 'docs/pro/js', f), 'utf8'), sb);
    return w.NBD_ESTIMATE_CONFIG;
  };
  const cfg = load(true);
  ok('Elite and Beyond promise the same yearly visit, by its new name', ['best', 'beyond'].every((k) => /20-year/.test(cfg.tierWarrantyText(k, true)) && /; annual courtesy Roof Check included/.test(cfg.tierWarrantyText(k, true)) && !/inspection/i.test(cfg.tierWarrantyText(k, true) + cfg.tierWarrantyBlurb(k, true))), cfg.tierWarrantyText('best', true));
  ok('no other package gained or lost it', ['economy', 'good', 'better'].every((k) => !/Roof Check|inspection/i.test(cfg.tierWarrantyText(k, true))));
  const old = cfg.tierWarrantyText('best', true).replace('Roof Check', 'inspection');
  ok("NBD's saved copy of the old sentence follows the new wording", /inspection/.test(old) && load(true, { best: old }).tierWarrantyText('best') === cfg.tierWarrantyText('best', true));
  ok("another company's saved sentence stays exactly as it saved it", load(false, { best: old }).tierWarrantyText('best') === old);
  // Siding Elite keeping "annual courtesy inspection" is siding-warranty-by-package-2026-10-15.

  console.log('certificate PDF');
  const Handlebars = require('../functions/node_modules/handlebars');
  const R = require('../functions/render-pdf'); R._registerPartialsOnce(); R._registerHelpersOnce();
  const tpl = Handlebars.compile(fs.readFileSync(path.join(ROOT, 'functions/print/templates/warranty.hbs'), 'utf8'));
  const cert = (productWord, isNbd) => tpl({ isElite: true, productWord, company: { isNbd, footerName: 'X' } });
  ok('roof certificate names the Roof Check, siding keeps inspection', /Annual courtesy Roof Check included/.test(cert('materials', true)) && /Annual courtesy inspection included/.test(cert('siding', true)));
  ok("another company's certificate promises neither", !/Annual courtesy/.test(cert('materials', false)));

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });

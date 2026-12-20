/**
 * tests/grok-qa-crm-p1-2026-12-20.test.js — Grok's Dec 20 live QA, P1 items.
 *
 * Ask Joe said "0 active leads" while the board showed 101; Beyond → Good /
 * Better kept HailGuard on the quote; contract and proposal descriptions
 * opened blank with an estimate attached and the Attic gate named no way
 * forward; form and estimate dates came out a day off on a device in another
 * zone; a typed address was replaced by a different road; Esc threw away Edit
 * Info edits; the board flashed "Still loading… Retry" on a normal reload.
 *
 * Run: node tests/grok-qa-crm-p1-2026-12-20.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

let passed = 0, failed = 0;
function ok(name, cond, detail) { if (cond) { passed++; console.log('  ✓ ' + name); } else { failed++; console.log('  ✗ ' + name + (detail ? ' — ' + detail : '')); } }
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

console.log('1. Ask Joe waits for the leads and never reports an unloaded pipeline as empty');
{
  const ai = read('docs/pro/js/ai.js');
  ok('sendJoeMessage waits for the leads before building the context', /await joeWaitForLeads\(8000\);\s*const ctx = buildJoeContext\(\);\s*await joeRunLoop\(ctx\);/.test(ai));
  ok('the context says whether the pipeline has loaded', /pipelineLoaded: joeLeadsLoaded\(\),/.test(ai));
  ok('an unloaded pipeline is told to the model as not loaded, never empty', /NOT LOADED YET[\s\S]{0,260}Never say it is empty/.test(ai));
  ok('loaded numbers win over earlier chat', /these numbers are the truth right now, and they win over anything said earlier in this chat/.test(ai));
  // joeWaitForLeads resolves once _leadsLoaded flips.
  const start = ai.indexOf('function joeLeadsLoaded()');
  const end = ai.indexOf('function buildJoeContext()');
  const win = { _leads: [], _leadsLoaded: false };
  const ctx = { window: win, setTimeout, Date, Array, Promise };
  vm.createContext(ctx);
  vm.runInContext(ai.slice(start, end) + '\nthis.wait = joeWaitForLeads; this.loaded = joeLeadsLoaded;', ctx);
  ok('not loaded with no leads', ctx.loaded() === false);
  const p = ctx.wait(3000);
  setTimeout(() => { win._leadsLoaded = true; }, 300);
  p.then((v) => { ok('the wait ends when the leads land', v === true); finish(); });
}

function rest() {
  console.log('2. Leaving Beyond swaps HailGuard out of the scope');
  {
    const ui = read('docs/pro/js/estimate-v2-ui.js');
    const at = ui.indexOf('  const _V2_TIER_SWAP');
    const end = ui.indexOf('\n  }', ui.indexOf('function _v2EnforceTierShingles')) + 4;
    const C = { isShingleItem: (it) => /^shingles-/.test(String(it.sub || '')), productTier: (t) => ({ economy: 'good', good: 'good', better: 'better', best: 'best', beyond: 'best' })[t],
      checkTierShingles: (tier, items) => ({ ok: tier !== 'beyond' || items.every((i) => i.code === 'RFG 240-TAMKO-HAIL'), problems: [] }) };
    const CAT = [
      { code: 'RFG 240-TAMKO-HAIL', name: 'TAMKO HailGuard', sub: 'shingles-impact', tier: 'best' },
      { code: 'RFG 240-TAMKO-HERITAGE', name: 'TAMKO Heritage', sub: 'shingles-arch', tier: 'good' },
      { code: 'RFG 240-TAMKO-TITAN', name: 'TAMKO Titan XT', sub: 'shingles-impact', tier: 'better' },
      { code: 'RFG 240-GAF-HD', name: 'GAF Timberline HD', sub: 'shingles-arch', tier: 'good' },
      { code: 'RFG RIDG-TAMKO', name: 'Ridge', sub: 'ridge', tier: 'any' },
    ];
    const toasts = [];
    const c = { window: { NBD_ESTIMATE_CONFIG: C, NBD_XACT_CATALOG: { find: (code) => CAT.find((x) => x.code === code) || null }, showToast: (m) => toasts.push(m) }, state: {} };
    vm.createContext(c);
    vm.runInContext(ui.slice(at, end) + '\nthis.enforce = _v2EnforceTierShingles;', c);
    c.state.scope = [{ code: 'RFG 240-TAMKO-HAIL' }, { code: 'RFG RIDG-TAMKO' }];
    c.enforce('better');
    ok('Beyond → Better: HailGuard becomes Titan XT, accessories stay', c.state.scope.map((x) => x.code).join() === 'RFG 240-TAMKO-TITAN,RFG RIDG-TAMKO', JSON.stringify(c.state.scope));
    ok('...and says so', /HailGuard is the Beyond shingle/.test(toasts.pop() || ''));
    c.state = { scope: [{ code: 'RFG 240-TAMKO-HAIL' }] };
    c.enforce('good');
    ok('Beyond → Good: HailGuard becomes Heritage', c.state.scope[0].code === 'RFG 240-TAMKO-HERITAGE');
    c.state = { scope: [{ code: 'RFG 240-GAF-HD' }] };
    c.enforce('beyond');
    ok('Good → Beyond still swaps to HailGuard and remembers the GAF pick', c.state.scope[0].code === 'RFG 240-TAMKO-HAIL' && c.state._shingleBeforeBeyond === 'RFG 240-GAF-HD');
    c.enforce('good');
    ok('Beyond → Good puts the rep\'s own GAF shingle back', c.state.scope[0].code === 'RFG 240-GAF-HD', c.state.scope[0].code);
    c.state = { scope: [{ code: 'RFG 240-GAF-HD' }] };
    c.enforce('beyond'); c.enforce('better');
    ok('...but not onto a tier it does not fit (Good shingle on Better → Titan XT)', c.state.scope[0].code === 'RFG 240-TAMKO-TITAN', c.state.scope[0].code);
    c.state = { scope: [{ code: 'RFG 240-TAMKO-HAIL' }] };
    ok('Beyond → Best keeps HailGuard (a Best-tier product)', c.enforce('best') === 0 && c.state.scope[0].code === 'RFG 240-TAMKO-HAIL');
    c.state = { scope: [{ code: 'RFG 240-GAF-HD' }] };
    ok('a Good job with no HailGuard is left alone', c.enforce('good') === 0 && c.state.scope[0].code === 'RFG 240-GAF-HD');
    ok('estimate-v2-ui cache version moved', /'js\/estimate-v2-ui\.js\?v=119'/.test(read('docs/pro/js/script-loader.js')));
  }

  console.log('3. Contract / proposal description fills from the attached estimate; the Attic gate has a button');
  {
    const pf = read('docs/pro/js/doc-preflight.js');
    ok('lead.scopeOfWork falls back to the estimate', /if \(!_lv && src === 'lead\.scopeOfWork'\) _lv = estimateScopeText\(ctx\.estimate\);/.test(pf));
    const at = pf.indexOf('  function estimateScopeText(est) {');
    const end = pf.indexOf('\n  }', pf.indexOf('function mapEstimateLineItems(est)')) + 4;
    const c = { window: {} };
    vm.createContext(c);
    vm.runInContext(pf.slice(at, end) + '\nthis.f = estimateScopeText;', c);
    ok('no estimate: blank', c.f(null) === '');
    ok('the estimate\'s own description wins', c.f({ description: ' Tear off and replace ', lineItems: [{ description: 'x' }] }) === 'Tear off and replace');
    ok('else its line names, one a line, no prices', c.f({ lineItems: [{ description: 'Tear off 1 layer', amount: 900 }, { description: 'TAMKO Heritage', amount: 8000 }] }) === 'Tear off 1 layer\nTAMKO Heritage');
    const dg = read('docs/pro/js/document-generator.js');
    ok('the gate toast carries an Open Attic check button', /undoText: 'Open Attic check'/.test(dg));
    ok('...that opens the panel here, or the customer page with #attic', /window\.NBDAtticPanel\.open\(\); return;[\s\S]{0,160}\/pro\/customer\.html\?id=' \+ encodeURIComponent\(leadId\) \+ '#attic'/.test(dg));
    ok('the customer page opens the panel for #attic', /location\.hash !== '#attic'/.test(read('docs/pro/js/customer-tasks-ui.js')) && /NBDAtticPanel\.open\(\)/.test(read('docs/pro/js/customer-tasks-ui.js')));
  }

  console.log('4. Today is the company\'s day');
  {
    const files = ['docs/pro/js/doc-preflight.js', 'docs/pro/js/document-generator-templates.js', 'docs/pro/js/estimate-v2-ui.js', 'docs/pro/js/attic-panel.js'];
    files.forEach((f) => ok(path.basename(f) + ' has the company-zone today helper', /function _nbdTenantTodayYmd\(\)/.test(read(f))));
    const pf = read('docs/pro/js/doc-preflight.js');
    ok('Proposal / Invoice / Start dates default to it', /case 'todayISO':\s*return _nbdTenantTodayYmd\(\);/.test(pf));
    ok('the invoice template\'s today() uses it', /function today\(\) \{ return longDate\(_nbdTenantTodayYmd\(\)\); \}/.test(read('docs/pro/js/document-generator-templates.js')));
    ok('the estimate PDF date uses it', (read('docs/pro/js/estimate-v2-ui.js').match(/_nbdTenantTodayYmd\(\)/g) || []).length >= 2);
    ok('the attic forms no longer slice UTC', !/formDate: new Date\(\)\.toISOString\(\)/.test(read('docs/pro/js/attic-panel.js')));
    // Behaviour: 11:30 PM Dec 19 Pacific is Dec 20 in New York.
    const src = pf.slice(pf.indexOf('function _nbdTenantTodayYmd()'), pf.indexOf('\n  }', pf.indexOf('function _nbdTenantTodayYmd()')) + 4);
    const RealDate = Date;
    const fixed = RealDate.parse('2026-12-20T07:30:00Z'); // 2:30 AM ET, 11:30 PM PT Dec 19
    function FakeDate(...a) { return a.length ? new RealDate(...a) : new RealDate(fixed); }
    FakeDate.now = () => fixed; FakeDate.UTC = RealDate.UTC; FakeDate.parse = RealDate.parse;
    const c = { window: { NBDJurisdiction: { resolveTimeZone: () => 'America/New_York' } }, Date: FakeDate, Intl, String };
    vm.createContext(c);
    vm.runInContext(src + '\nthis.f = _nbdTenantTodayYmd;', c);
    ok('a device behind ET still gets the company\'s date', c.f() === '2026-12-20', c.f());
  }

  console.log('5. A typed address is never replaced by a different road');
  {
    const ui = read('docs/pro/js/dashboard-ui.js');
    ok('the typed house number wins', /\[tHouse \|\| a\.house_number, road\]/.test(ui));
    ok('a typed street is replaced only by the same road', /const sameRoad = !tName \|\| \(road && firstWord\(road\) === firstWord\(tName\)\);/.test(ui));
  }

  console.log('6. Esc on Edit Info with unsaved edits asks first');
  {
    const em = read('docs/pro/js/customer-edit-modal.js');
    ok('a snapshot is taken when Edit Info opens', /window\.nbdModal\.open\('editCustomerModal'\);\s*window\._editInfoSnapshot = _editInfoValues\(\);/.test(em));
    ok('a capture-phase Esc listener', /document\.addEventListener\('keydown', function \(e\) \{[\s\S]*?\}, true\);/.test(em));
    ok('...that asks "Discard unsaved changes?"', /title: 'Discard unsaved changes\?'/.test(em));
    ok('...and lets an unchanged form close as before', /_editInfoValues\(\) === window\._editInfoSnapshot\) return;/.test(em));
    ok('customer.html loads it at v=12', /js\/customer-edit-modal\.js\?v=12/.test(read('docs/pro/customer.html')));
  }

  console.log('7. A normal reload waits 12 s before "Still loading… Retry"');
  ok('FAIL_GRACE_MS is 12000', /const FAIL_GRACE_MS = 12000;/.test(read('docs/pro/js/dashboard-load-status-banner.js')));
}

function finish() {
  rest();
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) process.exit(1);
}

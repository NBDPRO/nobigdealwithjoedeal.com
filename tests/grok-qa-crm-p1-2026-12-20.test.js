/**
 * tests/grok-qa-crm-p1-2026-12-20.test.js — Grok's Dec 20 live QA, P1 items.
 *
 * Ask Joe said "0 active leads" while the board showed 101; Beyond → Good /
 * Better kept HailGuard on the quote; contract and proposal descriptions
 * opened blank with an estimate attached and the Attic gate named no way
 * forward; form and estimate dates came out a day off on a device in another
 * zone; Esc threw away Edit Info edits. (The typed-address fix is run in
 * address-autocomplete-keeps-typed-city-2026-12-12; the 12 s banner grace in
 * load-status-banner-2026-12-12, gutter-review-bugs-2026-12-13 and
 * crm-master-fix-g3-2026-12-14, which tick the real banner clock.)
 *
 * Almost every check runs the real code, cut out of its file.
 * Run: node tests/grok-qa-crm-p1-2026-12-20.test.js
 */
'use strict';
const vm = require('vm');
const K = require('./lib/src-kit');
const H = require('./helpers/clause-v1-harness');

let passed = 0, failed = 0;
function ok(name, cond, detail) { if (cond) { passed++; console.log('  ✓ ' + name); } else { failed++; console.log('  ✗ ' + name + (detail ? ' — ' + detail : '')); } }
const read = K.read;

// 10:30 PM Dec 19 in Cincinnati (the company) is already Dec 20 in UTC, which
// is what new Date().toISOString().slice(0, 10) used to print.
const RealDate = Date;
const FIXED = RealDate.parse('2026-12-20T03:30:00Z');
class LateDate extends RealDate { constructor(...a) { if (a.length) super(...a); else super(FIXED); } static now() { return FIXED; } }

(async () => {
  console.log('1. Ask Joe waits for the leads and never reports an unloaded pipeline as empty');
  {
    const ai = read('docs/pro/js/ai.js');
    // sendJoeMessage: the wait comes before the context is built.
    const order = [];
    const c = {
      window: {}, _joeTyping: false, console,
      document: { getElementById: (id) => (id === 'joeInput' ? { value: 'how many leads?', style: {} } : null) },
      joeCancelPendingCard() {}, appendJoeMessage() {}, updateJoeContextBar() {},
      joeWaitForLeads: async (ms) => { order.push('wait:' + ms); return true; },
      buildJoeContext: () => { order.push('context'); return {}; },
      joeRunLoop: async () => { order.push('run'); },
    };
    vm.createContext(c);
    vm.runInContext('var _joeTyping = false;\n' + K.sliceFn(ai, 'sendJoeMessage') + '\nthis.send = sendJoeMessage;', c);
    await c.send();
    ok('sendJoeMessage waits (8 s cap) for the leads before building the context', order.join() === 'wait:8000,context,run', order.join());
    // The prompt the model gets, for an unloaded and a loaded pipeline.
    const pc = { window: {} };
    vm.createContext(pc);
    vm.runInContext(K.sliceFn(ai, 'joeGroundRules') + '\n' + K.sliceFn(ai, 'buildJoeSystemPrompt') + '\nthis.p = buildJoeSystemPrompt;', pc);
    const base = { pipelineValue: 0, closedRevenue: 0, collectedRevenue: null, totalLeads: 0, activeLeads: 0 };
    const cold = pc.p(Object.assign({}, base, { pipelineLoaded: false }));
    const warm = pc.p(Object.assign({}, base, { pipelineLoaded: true, totalLeads: 101, activeLeads: 101 }));
    ok('an unloaded pipeline is told to the model as not loaded, never empty', cold.indexOf('NOT LOADED YET') !== -1 && cold.indexOf('Never say it is empty') !== -1 && warm.indexOf('NOT LOADED YET') === -1);
    ok('loaded numbers win over anything said earlier in the chat', warm.indexOf('they win over anything said earlier in this chat') !== -1);
    // joeWaitForLeads / joeLeadsLoaded, run.
    const start = ai.indexOf('function joeLeadsLoaded()');
    const end = ai.indexOf('function buildJoeContext()');
    const win = { _leads: [], _leadsLoaded: false };
    const ctx = { window: win, setTimeout, Date, Array, Promise };
    vm.createContext(ctx);
    vm.runInContext(ai.slice(start, end) + '\nthis.wait = joeWaitForLeads; this.loaded = joeLeadsLoaded;', ctx);
    ok('not loaded with no leads', ctx.loaded() === false);
    const p = ctx.wait(3000);
    setTimeout(() => { win._leadsLoaded = true; }, 300);
    ok('the wait ends when the leads land', (await p) === true);
    // buildJoeContext reports the flag.
    const bc = { window: { _leads: [], _leadsLoaded: false, _estimates: [], _tasks: [] }, Date, Math, JSON, Array, Object, Number, String, console };
    vm.createContext(bc);
    try {
      vm.runInContext(ai.slice(start, end) + '\n' + K.sliceFn(ai, 'buildJoeContext') + '\nthis.b = buildJoeContext;', bc);
      const bctx = bc.b();
      ok('the context says the pipeline has not loaded', bctx.pipelineLoaded === false, JSON.stringify(bctx).slice(0, 120));
    } catch (e) { ok('the context says the pipeline has not loaded', false, e.message); }
  }

  {
  console.log('2. Leaving Beyond swaps HailGuard out of the scope');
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
  }

  console.log('3. Contract / proposal description fills from the attached estimate; the Attic gate has a button');
  {
    const pf = read('docs/pro/js/doc-preflight.js');
    const at = pf.indexOf('  function estimateScopeText(est) {');
    const end = pf.indexOf('\n  }', pf.indexOf('function mapEstimateLineItems(est)')) + 4;
    const c = { window: {} };
    vm.createContext(c);
    vm.runInContext(pf.slice(at, end) + '\nthis.f = estimateScopeText;', c);
    ok('no estimate: blank', c.f(null) === '');
    ok('the estimate\'s own description wins', c.f({ description: ' Tear off and replace ', lineItems: [{ description: 'x' }] }) === 'Tear off and replace');
    ok('else its line names, one a line, no prices', c.f({ lineItems: [{ description: 'Tear off 1 layer', amount: 900 }, { description: 'TAMKO Heritage', amount: 8000 }] }) === 'Tear off 1 layer\nTAMKO Heritage');
    // The real pre-flight: a proposal for a lead with no scope note, estimate attached.
    const DOCS = H.docs({});
    const w = DOCS.win;
    DOCS.sandbox.Date = LateDate;
    w.NBDJurisdiction = Object.assign({}, w.NBDJurisdiction || {}, { resolveTimeZone: () => 'America/New_York' });
    w._leadDoc = { firstName: 'Jane', lastName: 'Smith', address: '1 Elm St, Cincinnati, OH 45202', primaryEstimateId: 'E1' };
    w._currentLead = w._leadDoc;
    w._customerEstimates = [{ id: 'E1', grandTotal: 12000, lineItems: [{ description: 'Tear off 1 layer', amount: 2000 }, { description: 'TAMKO Heritage', amount: 10000 }] }];
    w.DocPreflight.open('proposal', 'lead_1');
    const st = w.DocPreflight._state;
    ok('the proposal opens with the estimate\'s lines as its description', st.values.projectDescription === 'Tear off 1 layer\nTAMKO Heritage', JSON.stringify(st.values.projectDescription));
    ok('...and the company\'s date, not the device\'s', st.values.date === '2026-12-19', String(st.values.date));
    w.DocPreflight.close();
    const dg = read('docs/pro/js/document-generator.js');
    ok('the gate toast carries an Open Attic check button that opens the panel here, or the customer page with #attic',
      /undoText: 'Open Attic check'[\s\S]{0,400}window\.NBDAtticPanel\.open\(\); return;[\s\S]{0,160}\/pro\/customer\.html\?id=' \+ encodeURIComponent\(leadId\) \+ '#attic'/.test(dg));
    ok('the customer page opens the panel for #attic', /location\.hash !== '#attic'[\s\S]{0,1200}NBDAtticPanel\.open\(\)/.test(read('docs/pro/js/customer-tasks-ui.js')));
  }

  console.log('4. Today is the company\'s day, in every file that dates a form');
  {
    for (const f of ['docs/pro/js/doc-preflight.js', 'docs/pro/js/document-generator-templates.js', 'docs/pro/js/estimate-v2-ui.js', 'docs/pro/js/attic-panel.js']) {
      const fn = K.sliceFn(read(f), '_nbdTenantTodayYmd');
      let got = null;
      if (fn) {
        const c = { window: { NBDJurisdiction: { resolveTimeZone: () => 'America/New_York' } }, Date: LateDate, Intl, String };
        vm.createContext(c);
        vm.runInContext(fn + '\nthis.f = _nbdTenantTodayYmd;', c);
        got = c.f();
      }
      ok(f.split('/').pop() + ': 10:30 PM Dec 19 in Cincinnati is still Dec 19 for the company', got === '2026-12-19', String(got));
    }
    // The templates' today(), through a real render: the Change Order's date line.
    const DOCS = H.docs({});
    DOCS.sandbox.Date = LateDate;
    const html = DOCS.win.NBDDocGen.renderChangeOrder({ homeownerName: 'Pat', address: '1 Main St', changeAmount: '100' });
    ok('a document printed tonight carries the company\'s date (December 19, 2026)', html.indexOf('December 19, 2026') !== -1 && html.indexOf('December 20, 2026') === -1);
    ok('the estimate PDF date and the attic forms use the helper',
      (read('docs/pro/js/estimate-v2-ui.js').match(/_nbdTenantTodayYmd\(\)/g) || []).length >= 3
      && /formDate: _nbdTenantTodayYmd\(\)|contractDate: _nbdTenantTodayYmd\(\)/.test(read('docs/pro/js/attic-panel.js')));
  }

  console.log('5. Esc on Edit Info with unsaved edits asks first');
  {
    const em = read('docs/pro/js/customer-edit-modal.js');
    const lAt = em.indexOf("document.addEventListener('keydown', function (e) {");
    const listenerSrc = em.slice(lAt, K.matchBrace(em, em.indexOf('{', lAt)) + 1) + ', true);';
    let keydown = null;
    const fields = [{ type: 'text', value: 'Jane' }, { type: 'checkbox', checked: false }];
    const modal = { classList: { contains: (c) => c === 'open' }, querySelectorAll: () => fields };
    const asked = [];
    let closed = 0;
    const win = { nbdModal: { confirm: (o) => { asked.push(o); return Promise.resolve(true); } } };
    const c = {
      window: win, closeEditCustomerModal: () => { closed++; },
      document: { getElementById: (id) => (id === 'editCustomerModal' ? modal : null), addEventListener: (t, fn, cap) => { if (t === 'keydown' && cap === true) keydown = fn; } },
    };
    vm.createContext(c);
    vm.runInContext(K.sliceFn(em, '_editInfoValues') + '\nlet _editInfoAsking = false;\n' + listenerSrc, c);
    ok('a capture-phase Esc listener is added', typeof keydown === 'function');
    win._editInfoSnapshot = vm.runInContext('_editInfoValues()', c);
    const esc = () => { const e = { key: 'Escape', stopped: false, stopPropagation() { this.stopped = true; }, preventDefault() {} }; keydown(e); return e; };
    let e = esc();
    ok('an unchanged form closes as before (no question, Esc not stopped)', asked.length === 0 && !e.stopped);
    fields[0].value = 'Janet';
    e = esc();
    await new Promise((r) => setImmediate(r));
    ok('a changed form asks "Discard unsaved changes?" and holds the Esc', asked.length === 1 && asked[0].title === 'Discard unsaved changes?' && e.stopped);
    ok('"Discard" closes it', closed === 1);
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) process.exit(1);
})().catch((e) => { console.log('  ✗ threw — ' + (e && e.stack)); process.exit(1); });

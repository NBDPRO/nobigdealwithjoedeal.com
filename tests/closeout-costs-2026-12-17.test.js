#!/usr/bin/env node
/**
 * Close-out "Costs logged" row (2026-12-17): docs/pro/js/job-closeout.js.
 *
 * A finished job cannot read "All done" on the Finished-job check until
 * materials and crew / sub cost are on the job (or the owner marked that kind
 * "none on this job"). The other kinds are optional lines. It warns only:
 * payments and invoices are never held. Owner roles see the gross margin in
 * Joe's bands (50%+ target, 40-50 under, 30-40 red, under 30 danger) once the
 * costs are in. Dark behind the closeoutCostsCheck flag (absent = off).
 *
 * SYNTHETIC amounts only. Run: node tests/closeout-costs-2026-12-17.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { parseTags, cssRule } = require('./lib/src-kit.js');
const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const C = require(path.join(ROOT, 'docs/pro/js/job-closeout.js'));
const CA = require(path.join(ROOT, 'docs/pro/js/job-cost-audit-logic.js'));
let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); failed++; }
}
const st = (r, k) => (r.rows.filter((x) => x.key === k)[0] || {}).state;
const cost = (o) => Object.assign({ costType: 'direct', amountCents: 0, taxCents: 0 }, o);
const MAT = cost({ id: 'm1', category: 'materials', amountCents: 400000 });
const SUB = cost({ id: 's1', category: 'subcontractor', auditKind: 'sub', amountCents: 300000 });
const DONE5 = { warrantyCertFiledAt: 1, reviewRequested: true };
const CTX5 = { photos: [{ phase: 'after' }], invoices: [{ status: 'sent' }], paidInFull: true };
const on = (extra) => Object.assign({}, CTX5, { costsCheck: true }, extra || {});

console.log('flag off: the card is exactly what it was');
const off = C.evaluate(DONE5, CTX5);
ok('no costs row, 5 of 5, complete', !off.rows.some((r) => r.key === 'costs') && off.total === 5 && off.complete);
ok('costsCheck must be exactly true', C.evaluate(DONE5, Object.assign({}, CTX5, { costsCheck: 'yes', costs: [] })).total === 5);
ok('flag name', C.COSTS_FLAG === 'closeoutCostsCheck');

console.log('the costs row gates "All done"');
let r = C.evaluate(DONE5, on({ costs: [], collectedCents: 1000000 }));
ok('no costs: row todo, 5 of 6, not complete', st(r, 'costs') === 'todo' && r.done === 5 && r.total === 6 && !r.complete);
ok('the costs row sits right after "Balance collected"', r.rows.map((x) => x.key).indexOf('costs') === r.rows.map((x) => x.key).indexOf('paid') + 1);
ok('next step is the costs row', r.next && r.next.key === 'costs');
ok('hint names both missing kinds', /materials and crew \/ sub cost/.test(r.next.hint));
r = C.evaluate(DONE5, on({ costs: [MAT], collectedCents: 1000000 }));
ok('materials only: still todo, missing crew / sub', st(r, 'costs') === 'todo' && JSON.stringify(r.costs.missing) === '["sub"]' && /crew \/ sub cost/.test(r.next.hint) && !/materials/.test(r.next.hint));
r = C.evaluate(DONE5, on({ costs: [SUB], collectedCents: 1000000 }));
ok('crew only: still todo, missing materials', st(r, 'costs') === 'todo' && JSON.stringify(r.costs.missing) === '["materials"]');
r = C.evaluate(DONE5, on({ costs: [MAT, SUB], collectedCents: 1000000 }));
ok('materials + crew: done, 6 of 6, All done', st(r, 'costs') === 'done' && r.done === 6 && r.complete);
ok('direct labor counts as crew cost', st(C.evaluate(DONE5, on({ costs: [MAT, cost({ category: 'direct_labor', amountCents: 5000 })], collectedCents: 1 })), 'costs') === 'done');
r = C.evaluate(DONE5, on({ costs: null, collectedCents: 1000000 }));
ok('costs not loaded = unknown, never done, never complete', st(r, 'costs') === 'unknown' && !r.complete && r.costs.marginStatus === 'unknown');
ok('warranty still open: costs comes first (row order), then warranty once costs are in',
  C.evaluate({}, on({ costs: [] })).next.key === 'costs' && C.evaluate({}, on({ costs: [MAT, SUB] })).next.key === 'warranty');

console.log('what does and does not count as a logged cost');
ok('a deleted row does not count', st(C.evaluate(DONE5, on({ costs: [MAT, Object.assign({}, SUB, { deleted: true })] })), 'costs') === 'todo');
ok('an overhead row does not count', st(C.evaluate(DONE5, on({ costs: [MAT, Object.assign({}, SUB, { costType: 'overhead' })] })), 'costs') === 'todo');
ok('a $0 row does not count', st(C.evaluate(DONE5, on({ costs: [MAT, Object.assign({}, SUB, { amountCents: 0 })] })), 'costs') === 'todo');
const EST = Object.assign({}, SUB, { estimated: true });
r = C.evaluate(DONE5, on({ costs: [MAT, EST], collectedCents: 1000000 }));
ok('an estimated crew cost counts as entered (the scoreboard rule) and is marked', st(r, 'costs') === 'done' && r.costs.estimated === true);
const FLASH = cost({ category: 'materials', auditKind: 'other', auditType: 'flashings', amountCents: 20000 });
r = C.evaluate(DONE5, on({ costs: [FLASH, SUB] }));
ok('a flashings line (kind other) does not stand in for the material receipts', st(r, 'costs') === 'todo' && r.costs.missing[0] === 'materials');
const STEEP = cost({ category: 'subcontractor', auditKind: 'other', auditType: 'steep_story_layer', amountCents: 30000 });
ok('a steep / story / layer charge does not stand in for the crew cost', C.evaluate(DONE5, on({ costs: [MAT, STEEP] })).costs.missing[0] === 'sub');

console.log('"none on this job" and the auditor\'s own answers');
r = C.evaluate(Object.assign({ costAudit: { asked: { sub: 'na' } } }, DONE5), on({ costs: [MAT], collectedCents: 1000000 }));
ok('sub marked none + materials logged = done', st(r, 'costs') === 'done' && r.costs.required.filter((x) => x.key === 'sub')[0].status === 'none');
r = C.evaluate(Object.assign({ costAudit: { asked: { sub: 'na', materials: 'na' } } }, DONE5), on({ costs: [], collectedCents: 0 }));
ok('both marked none = done', st(r, 'costs') === 'done');
r = C.evaluate(Object.assign({ costAudit: { asked: { sub: 'skip@0:0:0' } } }, DONE5), on({ costs: [MAT] }));
ok('a Skip / Unsure answer is not "none"', st(r, 'costs') === 'todo');
const sumNone = CA.summarize(500000, []);
const auditDone = { complete: true, completeSig: CA.signature(sumNone) };
ok('the auditor\'s "costs complete" (numbers unchanged) counts', st(C.evaluate(Object.assign({ costAudit: auditDone }, DONE5), on({ costs: [], collectedCents: 500000 })), 'costs') === 'done');
ok('negative control: "costs complete" on other numbers does not', st(C.evaluate(Object.assign({ costAudit: auditDone }, DONE5), on({ costs: [MAT], collectedCents: 500000 })), 'costs') === 'todo');

console.log('optional lines: listed, never required');
const DUMP = cost({ category: 'equipment_dumpster', amountCents: 45000 });
const DELIV = cost({ category: 'other_direct', auditKind: 'other', auditType: 'delivery', amountCents: 7500 });
r = C.evaluate(DONE5, on({ costs: [MAT, SUB, DUMP, DELIV, FLASH], collectedCents: 1000000 }));
const opt = (k) => r.costs.optional.filter((o) => o.key === k)[0];
ok('the eight optional lines, in order', JSON.stringify(C.OPTIONAL_LINES.map((o) => o.key)) === JSON.stringify(['dumpster', 'permit', 'disposal', 'delivery', 'flashings', 'chimney_flashing', 'ice_water', 'steep_story_layer']));
ok('dumpster line sums the dumpster kind', opt('dumpster').cents === 45000 && opt('dumpster').status === 'logged');
ok('delivery and flashings lines read the auditor\'s cost type', opt('delivery').cents === 7500 && opt('flashings').cents === 20000);
ok('an empty optional line is open, and the row is still done', opt('permit').status === 'open' && st(r, 'costs') === 'done');
ok('a permit the auditor answered "Not applicable" reads none', C.evaluate({ costAudit: { asked: { permit: 'na' } } }, on({ costs: [] })).costs.optional.filter((o) => o.key === 'permit')[0].status === 'none');

console.log('gross margin in Joe\'s bands (internal)');
const band = (gp, col) => C.gmBand(gp, col);
ok('exactly 50.0% is target', band(50000, 100000) === 'target');
ok('49.9% is under target', band(49900, 100000) === 'under');
ok('exactly 40.0% is under target', band(40000, 100000) === 'under');
ok('39.9% is red', band(39900, 100000) === 'red');
ok('exactly 30.0% is red', band(30000, 100000) === 'red');
ok('29.9% is danger', band(29900, 100000) === 'danger');
ok('a loss is danger', band(-100, 100000) === 'danger');
ok('nothing collected = no band', band(0, 0) === null);
ok('bands are 50 / 40 / 30', JSON.stringify(C.GM_BANDS) === '{"targetPct":50,"underPct":40,"redPct":30}');
r = C.evaluate(DONE5, on({ costs: [MAT, SUB, DUMP], collectedCents: 1500000 }));
ok('margin = collected minus every logged cost: (15000-7450)/15000 = 50.3%, target', r.costs.marginStatus === 'ok' && r.costs.grossProfitCents === 755000 && r.costs.gmPct === 50.3 && r.costs.band === 'target');
const LEAD = cost({ category: 'lead_acquisition', amountCents: 100000 });
r = C.evaluate(DONE5, on({ costs: [MAT, SUB, LEAD], collectedCents: 1000000 }));
ok('a lead-cost row is the source\'s spend, not a job cost (scoreboard rule)', r.costs.costCents === 700000 && r.costs.gmPct === 30 && r.costs.band === 'red');
const CREDIT = cost({ category: 'materials', entryType: 'credit', amountCents: 50000 });
ok('a credit row lowers the cost', C.evaluate(DONE5, on({ costs: [MAT, SUB, CREDIT], collectedCents: 1000000 })).costs.costCents === 650000);
ok('no margin while a kind is missing', C.evaluate(DONE5, on({ costs: [MAT], collectedCents: 1000000 })).costs.marginStatus === 'costs_missing' && C.evaluate(DONE5, on({ costs: [MAT], collectedCents: 1000000 })).costs.gmPct === null);
ok('no margin with nothing collected', C.evaluate(DONE5, on({ costs: [MAT, SUB], collectedCents: 0 })).costs.marginStatus === 'no_payment');
ok('no margin while the invoices are unknown', C.evaluate(DONE5, on({ costs: [MAT, SUB], collectedCents: null })).costs.marginStatus === 'unknown');
// Once #3494's gmBand is in job-cost-audit-logic.js, the card uses it.
const sb = { NBDJobCostAudit: Object.assign({}, CA, { gmBand: () => 'stub' }) };
sb.window = sb;
vm.runInNewContext(read('docs/pro/js/job-closeout.js'), sb);
ok('uses the scoreboard\'s gmBand when present', sb.JobCloseout.gmBand(1, 1) === 'stub');

console.log('the "none" tick');
const p = C.costNonePatch('sub', true, 'U1', 'TS');
ok('patch writes the auditor\'s "na" answer and who / when', p['costAudit.asked.sub'] === 'na' && p['costAudit.updatedBy'] === 'U1' && p['costAudit.updatedAt'] === 'TS' && Object.keys(p).length === 3);
ok('undo clears it', C.costNonePatch('materials', false, 'U1', 'TS')['costAudit.asked.materials'] === null);
ok('"na" is what the auditor reads as Not applicable', CA.askedAnswer({ asked: { sub: C.costNonePatch('sub', true)['costAudit.asked.sub'] } }, 'sub', CA.summarize(0, [])) === 'na');

console.log('render');
function sandbox(lead, o) {
  o = o || {};
  const panel = { innerHTML: '', hidden: true, handlers: {}, addEventListener(n, f) { this.handlers[n] = f; } };
  const writes = [], reads = [];
  const win = {
    document: { getElementById: (id) => (id === 'closeoutPanel' ? panel : null) },
    _currentLead: lead,
    _customerPhotos: [{ phase: 'after' }],
    NBDRevenue: { cached: () => [{ leadId: 'L1', status: 'sent', payments: [{ amount: 15000, at: 1 }] }], collectedByLead: () => ({ L1: 15000 }) },
    ReviewEngine: { paidInFullFor: () => true },
    PostJobDrafts: { moments: () => ({ review: true, referral: false }) },
    NBDFlags: { enabled: (n) => o.flag !== false && n === 'closeoutCostsCheck' },
    _user: { uid: 'U1' },
    _userClaims: { role: o.role == null ? '' : o.role },
    db: {}, doc: (db, c, id) => ({ c, id }), collection: (db, c) => c, where: (...a) => a, query: (...a) => a,
    getDocs: async (q) => { reads.push(q); if (o.fail) throw new Error('denied'); return { docs: (o.rows || []).map((r, i) => ({ id: 'e' + i, data: () => r })) }; },
    updateDoc: async (ref, data) => { writes.push({ ref, data }); },
    serverTimestamp: () => 'TS',
    showToast: () => {}
  };
  win.window = win;
  vm.runInNewContext(read('docs/pro/js/job-cost-audit-logic.js'), win);
  vm.runInNewContext(read('docs/pro/js/job-closeout.js'), win);
  return { win, panel, writes, reads };
}
const tick = () => new Promise((res) => setImmediate(res));
const FIN = () => ({ id: 'L1', stage: 'closed', warrantyCertFiledAt: 1, reviewRequested: true });

(async () => {
  let s = sandbox(FIN(), { flag: false, rows: [] });
  s.win.JobCloseout.render(); await tick();
  ok('flag off: All done, no costs row, no expenses read', /All done/.test(s.panel.innerHTML) && !/Costs logged/.test(s.panel.innerHTML) && s.reads.length === 0);

  s = sandbox(FIN(), { rows: [] });
  s.win.JobCloseout.render();
  ok('flag on, costs loading: shown as loading, not All done', /Loading: <\/span>Costs logged/.test(s.panel.innerHTML) && !/All done/.test(s.panel.innerHTML));
  await tick(); await tick();
  ok('after the read: to do, 5 of 6', /To do: <\/span>Costs logged/.test(s.panel.innerHTML) && /5 of 6/.test(s.panel.innerHTML));
  ok('owner sees both "none" ticks', /data-jco-cost-none="materials"/.test(s.panel.innerHTML) && /data-jco-cost-none="sub"/.test(s.panel.innerHTML));
  ok('optional lines are listed', /Other costs \(optional\)/.test(s.panel.innerHTML) && /Extra ice and water courses/.test(s.panel.innerHTML) && /Steep \/ story \/ layer charge/.test(s.panel.innerHTML) && /Chimney flashing/.test(s.panel.innerHTML));
  ok('it warns only: the review draft button is still offered', /data-jco-draft="review"/.test(s.panel.innerHTML));
  ok('it says invoices and payments are never held', /Invoices and payments are never held/.test(s.panel.innerHTML));
  ok('one read per minute: the re-render did not read again', s.reads.length === 1);

  // Click the tick: the module writes the "na" answer and redraws.
  s.panel.handlers.click({ target: { closest: () => ({ hasAttribute: (a) => a === 'data-jco-cost-none', getAttribute: () => 'sub', disabled: false }) } });
  await tick(); await tick();
  ok('tick writes costAudit.asked.sub = na on the lead', s.writes.length === 1 && s.writes[0].ref.c === 'leads' && s.writes[0].ref.id === 'L1' && s.writes[0].data['costAudit.asked.sub'] === 'na');
  ok('after the tick the crew line reads none, with Undo', /None on this job/.test(s.panel.innerHTML) && /data-jco-cost-undo="sub"/.test(s.panel.innerHTML));

  s = sandbox(FIN(), { rows: [MAT, SUB] });
  s.win.JobCloseout.render(); await tick(); await tick();
  ok('costs in: All done and the margin band shows', /All done/.test(s.panel.innerHTML) && /Gross margin 53.3%/.test(s.panel.innerHTML) && /On target \(50%\+\)/.test(s.panel.innerHTML) && /jco-band-target/.test(s.panel.innerHTML));

  s = sandbox(FIN(), { rows: [cost({ category: 'materials', amountCents: 800000 }), cost({ category: 'subcontractor', amountCents: 500000 })] });
  s.win.JobCloseout.render(); await tick(); await tick();
  ok('a thin job shows danger', /Danger \(under 30%\)/.test(s.panel.innerHTML) && /jco-band-danger/.test(s.panel.innerHTML));

  s = sandbox(FIN(), { rows: [MAT, SUB], role: 'sales_rep' });
  s.win.JobCloseout.render(); await tick(); await tick();
  ok('a sales rep sees the row but no costs, margin or ticks', /Costs logged/.test(s.panel.innerHTML) && !/Gross margin|\$|data-jco-cost-none|Job costs/.test(s.panel.innerHTML));
  s = sandbox(FIN(), { rows: [], role: 'viewer' });
  s.win.JobCloseout.render(); await tick(); await tick();
  ok('a viewer\'s hint says the owner logs it', /The owner logs this job’s costs/.test(s.panel.innerHTML) && !/data-jco-cost-none/.test(s.panel.innerHTML));

  s = sandbox(FIN(), { rows: [], fail: true });
  s.win.JobCloseout.render(); await tick(); await tick();
  ok('a failed read stays unknown, never done', /Loading: <\/span>Costs logged/.test(s.panel.innerHTML) && !/All done/.test(s.panel.innerHTML));

  s = sandbox({ id: 'L1', stage: 'approved' }, { rows: [] });
  s.win.JobCloseout.render(); await tick();
  ok('unfinished job: card hidden, no expenses read', s.panel.hidden === true && s.reads.length === 0);

  console.log('wording + wiring');
  // Every rep-facing string the card can draw, from the module's own data and a full render.
  s = sandbox(FIN(), { rows: [MAT, SUB, DUMP] });
  s.win.JobCloseout.render(); await tick(); await tick();
  const shown = s.panel.innerHTML + ' ' + JSON.stringify([C.REQUIRED_KINDS, C.OPTIONAL_LINES, C.BAND_LABEL]) +
    ' ' + C.evaluate({}, on({ costs: [] })).rows.map((x) => x.label + ' ' + x.hint).join(' ');
  ok('no banned or hourly words on the card (inspection / assessment / hourly)', !/inspection|assessment|hourly|per hour/i.test(shown));
  ok('reads only the job\'s expenses, never invoices', s.reads.length >= 1 && s.reads.every((q) => q[0] === 'expenses'));
  ok('writes nothing on its own (only the tick writes)', s.writes.length === 0);
  // The logic file loads on demand: not on the page, fetched once the flag is on.
  const loads = [];
  const lz = { document: { getElementById: () => ({ innerHTML: '', hidden: true, addEventListener() {} }) }, _currentLead: FIN(), _customerPhotos: [],
    NBDFlags: { enabled: () => true }, ScriptLoader: { load: (src) => { loads.push(src); return Promise.resolve(); } } };
  lz.window = lz;
  vm.runInNewContext(read('docs/pro/js/job-closeout.js'), lz);
  lz.JobCloseout.render(); lz.JobCloseout.render();
  await tick(); await tick(); await tick();
  ok('flag on: loads js/job-cost-audit-logic.js once through ScriptLoader (no reload loop)', loads.length === 1 && /^js\/job-cost-audit-logic\.js\?v=\d+$/.test(loads[0]));
  const loaderV = (read('docs/pro/js/script-loader.js').match(/'js\/job-cost-audit-logic\.js\?v=(\d+)'/) || [])[1];
  ok('same ?v as the expenses bundle (one cache key)', loads[0] === 'js/job-cost-audit-logic.js?v=' + loaderV);
  const doc = parseTags(read('docs/pro/customer.html'));
  const tags = doc.all.filter((e) => e.tag === 'script' && /^js\/job-(closeout|cost-audit-logic)\.js/.test(e.attrs.src || ''));
  ok('customer.html: job-closeout.js deferred, the cost logic not eager', tags.length === 1 && 'defer' in tags[0].attrs && /job-closeout/.test(tags[0].attrs.src));
  const css = read('docs/pro/css/job-closeout.css');
  ok('the band classes are styled', ['.jco-costs', '.jco-band-target', '.jco-band-under', '.jco-band-red', '.jco-band-danger'].every((sel) => cssRule(css, sel)));
  ok('danger and red bands use the red token', /--red/.test(cssRule(css, '.jco-band-danger')['border-left-color']) && /--green/.test(cssRule(css, '.jco-band-target')['border-left-color']));

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();

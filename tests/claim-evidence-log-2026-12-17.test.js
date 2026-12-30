/**
 * tests/claim-evidence-log-2026-12-17.test.js
 *
 * Claim jobs get two internal records (Joe, 2026-12-17, game plan rows 32 /
 * 63 / Q1, top-20 #20), both on the existing Claim Details card
 * (docs/pro/js/claim-core.js; the code lives in claim-evidence-log.js, loaded
 *  on first use), documentation only:
 *   1. the four-pillar evidence checklist (date of loss, cause of loss,
 *      product specifications, detailed estimate), each with a checkbox, a
 *      date and the file in the customer folder, plus the checkpoint
 *      "estimate in the carrier file before the adjuster visit" marked
 *      "Pending attorney";
 *   2. a carrier-response log (submitted / carrier response / written
 *      confirmation received / outcome: approved, partial, denied, pending;
 *      amounts optional, kept in cents) and a win/loss summary across claim
 *      jobs (dashboard Reports).
 * Wording: never "matching"; nothing drafted or sent; the only write is the
 * lead doc on Save.
 *
 * Synthetic data only. Run: node tests/claim-evidence-log-2026-12-17.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const CORE_PATH = path.join(ROOT, 'docs', 'pro', 'js', 'claim-core.js');
// The evidence checklist, the carrier log and the Reports summary live in their own
// file, loaded on first use (not at boot: tests/dashboard-boot-budget-2026-10-03.test.js).
const LOG_PATH = path.join(ROOT, 'docs', 'pro', 'js', 'claim-evidence-log.js');

let passed = 0, failed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail ? '\n      ' + detail : '')); }
}

// A tiny DOM: elements by id, createElement + body.appendChild, events.
function makeWorld(opts) {
  const o = opts || {};
  const els = {};
  const listeners = {};
  function el(id) {
    return { id: id || '', innerHTML: '', value: '', checked: false, disabled: false, textContent: '', className: '',
      style: {}, classList: { add() {}, remove() {} }, remove() { if (this.id) delete els[this.id]; } };
  }
  const document = {
    getElementById: (id) => els[id] || null,
    createElement: () => el(''),
    body: { appendChild: (e) => { if (e.id) els[e.id] = e; } },
    addEventListener: (type, fn) => { (listeners[type] = listeners[type] || []).push(fn); }
  };
  const writes = [];
  const toasts = [];
  const window = {
    document,
    db: { name: 'db' },
    doc: (db, col, id) => ({ col, id }),
    updateDoc: async (ref, data) => { writes.push({ ref, data }); },
    showToast: (m, k) => toasts.push([k, m]),
    _customerId: 'lead_test_1'
  };
  const sandbox = { window, document, console, Date, Math, Number, String, Array, Object, JSON, isFinite, isNaN, Promise };
  const loads = [];
  // ScriptLoader stand-in: records the src and runs claim-evidence-log.js, the one file claim-core asks for.
  if (o.loader) window.ScriptLoader = { load: (src) => { loads.push(src); vm.runInContext(fs.readFileSync(LOG_PATH, 'utf8'), ctx, { filename: 'claim-evidence-log.js' }); return Promise.resolve(); } };
  const ctx = vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(CORE_PATH, 'utf8'), ctx, { filename: 'claim-core.js' });
  if (!o.coreOnly) vm.runInContext(fs.readFileSync(LOG_PATH, 'utf8'), ctx, { filename: 'claim-evidence-log.js' });
  return { window, document, els, el, writes, toasts, loads, fire: (t) => (listeners[t] || []).forEach((f) => f({})) };
}

function textOf(html) { return String(html).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' '); }
const BANNED = /\bmatching\b|\binspection\b|\bassessment\b/i;

(async () => {
  const W = makeWorld();
  const CC = W.window.ClaimCore;

  console.log('\n1. the four pillars and the checkpoint');
  ok('four pillars, in order: date of loss, cause of loss, product specifications, detailed estimate',
    JSON.stringify(CC.EVIDENCE_PILLARS.map((p) => p.label)) === JSON.stringify(['Date of loss', 'Cause of loss', 'Product specifications', 'Detailed estimate']));
  ok('the checkpoint is "estimate in the carrier file before the adjuster visit", noted "Pending attorney"',
    CC.EVIDENCE_CHECKPOINT.label === 'Estimate in the carrier file before the adjuster visit' && CC.EVIDENCE_CHECKPOINT.note === 'Pending attorney');
  ok('the product-specifications hint argues compatibility, availability and repairability (never "matching")',
    /compatibility, availability and repairability/.test(CC.EVIDENCE_PILLARS[2].hint)
    && CC.EVIDENCE_PILLARS.every((p) => !BANNED.test(p.label + ' ' + p.hint)));
  {
    const e = CC.normalizeEvidence({});
    ok('a lead with nothing recorded: 0 of 4, every item unchecked with no date or file',
      e.done === 0 && e.total === 4 && e.items.every((i) => !i.done && !i.date && !i.ref) && !e.checkpoint.done && e.checkpoint.timing === '');
  }
  {
    const e = CC.normalizeEvidence({ claimEvidence: {
      dateOfLoss: { done: true, date: '2026-08-14', ref: 'Docs/storm-report.pdf' },
      causeOfLoss: { done: 'yes', date: '2026-02-30', ref: 'Photos/2026-08-20' },
      detailedEstimate: { done: true, date: 'Aug 22', ref: '  Docs/estimate.pdf  ' },
      estimateInCarrierFile: { done: true, date: '2026-08-25' } }, adjusterMeetingDate: '2026-08-28' });
    ok('only done === true counts as checked (2 of 4); an impossible or free-text date is dropped',
      e.done === 2 && e.items[1].done === false && e.items[1].date === '' && e.items[3].date === '' && e.items[0].date === '2026-08-14');
    ok('the file in the customer folder is kept (trimmed)', e.items[0].ref === 'Docs/storm-report.pdf' && e.items[3].ref === 'Docs/estimate.pdf');
    ok('checkpoint dated before the adjuster meeting → "before"', e.checkpoint.done && e.checkpoint.timing === 'before');
    const same = CC.normalizeEvidence({ claimEvidence: { estimateInCarrierFile: { date: '2026-08-28' } }, adjusterMeetingDate: '2026-08-28' });
    const after = CC.normalizeEvidence({ claimEvidence: { estimateInCarrierFile: { date: '2026-08-30' } }, adjusterMeetingDate: '2026-08-28' });
    const none = CC.normalizeEvidence({ claimEvidence: { estimateInCarrierFile: { date: '2026-08-30' } } });
    ok('...same day → "same_day", later → "after", no meeting on file → no call made',
      same.checkpoint.timing === 'same_day' && after.checkpoint.timing === 'after' && none.checkpoint.timing === '');
  }
  {
    const b = CC.buildEvidence({ dateOfLoss: { done: true, date: '2026-08-14', ref: 'Docs/a.pdf' }, bogus: { done: true }, productSpecs: { done: 1 } }, 1781000000000);
    ok('buildEvidence writes exactly the four pillars + checkpoint + updatedAtMs, nothing else',
      JSON.stringify(Object.keys(b).sort()) === JSON.stringify(['causeOfLoss', 'dateOfLoss', 'detailedEstimate', 'estimateInCarrierFile', 'productSpecs', 'updatedAtMs'])
      && b.dateOfLoss.done === true && b.productSpecs.done === false && b.updatedAtMs === 1781000000000);
  }

  console.log('\n2. the carrier-response log');
  ok('entry kinds: submitted, carrier response, written confirmation received, outcome',
    JSON.stringify(CC.CARRIER_KINDS.map((k) => k[0])) === JSON.stringify(['submitted', 'carrier_response', 'written_confirmation', 'outcome'])
    && CC.CARRIER_KINDS[2][1] === 'Written confirmation received');
  ok('outcomes: approved, partial, denied, pending',
    JSON.stringify(CC.CARRIER_OUTCOMES.map((k) => k[0])) === JSON.stringify(['approved', 'partial', 'denied', 'pending']));
  ok('an entry needs a kind and a real date', !!CC.buildCarrierEntry({ date: '2026-09-01' }).error
    && !!CC.buildCarrierEntry({ kind: 'submitted', date: '' }).error && !!CC.buildCarrierEntry({ kind: 'submitted', date: '2026-13-01' }).error);
  ok('amounts are optional, but a non-number or a negative one is refused',
    !CC.buildCarrierEntry({ kind: 'submitted', date: '2026-09-01' }).error
    && !!CC.buildCarrierEntry({ kind: 'submitted', date: '2026-09-01', requested: 'lots' }).error
    && !!CC.buildCarrierEntry({ kind: 'submitted', date: '2026-09-01', approved: '-5' }).error);
  {
    const r = CC.buildCarrierEntry({ kind: 'outcome', outcome: 'partial', date: '2026-09-10', requested: '$18,250.50', approved: '15000', note: '  letter   in Docs  ' }, 1781000000000);
    ok('amounts are stored in whole cents ($18,250.50 → 1825050, 15000 → 1500000)', r.entry.requestedCents === 1825050 && r.entry.approvedCents === 1500000);
    ok('an outcome entry keeps its outcome; the note is trimmed; the entry is stamped', r.entry.outcome === 'partial' && r.entry.note === 'letter in Docs'
      && r.entry.atMs === 1781000000000 && /^cl_/.test(r.entry.id));
    const s = CC.buildCarrierEntry({ kind: 'submitted', outcome: 'approved', date: '2026-09-01' });
    ok('a non-outcome entry carries no outcome', s.entry.outcome === '' && s.entry.requestedCents === null);
    const p = CC.buildCarrierEntry({ kind: 'outcome', outcome: 'won-big', date: '2026-09-01' });
    ok('an unknown outcome reads as pending', p.entry.outcome === 'pending');
  }
  {
    const lead = { carrierLog: [
      { id: 'c', date: '2026-09-10', kind: 'outcome', outcome: 'denied', atMs: 3 },
      { id: 'x', date: 'soon', kind: 'outcome', outcome: 'approved' },
      { id: 'a', date: '2026-08-22', kind: 'submitted', atMs: 1 },
      { id: 'y', date: '2026-08-23', kind: 'phoned_adjuster' },
      { id: 'd', date: '2026-09-10', kind: 'outcome', outcome: 'partial', atMs: 4 },
      { id: 'b', date: '2026-09-01', kind: 'written_confirmation', atMs: 2 }] };
    const log = CC.normalizeCarrierLog(lead);
    ok('the log reads oldest first and drops undated or unknown-kind entries', log.map((e) => e.id).join(',') === 'a,b,c,d');
    ok('the claim outcome is the latest outcome entry', CC.claimOutcome(lead) === 'partial');
    ok('no outcome entry → no outcome', CC.claimOutcome({ carrierLog: [{ date: '2026-09-01', kind: 'submitted' }] }) === '' && CC.claimOutcome({}) === '');
  }

  console.log('\n3. win/loss across claim jobs');
  {
    const out = (o, req, appr) => ({ date: '2026-09-10', kind: 'outcome', outcome: o, requestedCents: req, approvedCents: appr });
    const leads = [
      { jobType: 'insurance', carrierLog: [out('approved', 1000000, 1000000)] },
      { insCarrier: 'ZZ Mutual', carrierLog: [out('denied', 500000, null)] },
      { claimNumber: 'C-3', carrierLog: [out('pending', null, null), out('partial', 800000, 600000)] },
      { claimStatus: 'Claim Filed', carrierLog: [out('pending', null, null)] },
      { jobType: 'insurance' },
      { jobType: 'cash' },
      { jobType: 'insurance', deleted: true, carrierLog: [out('approved', 1, 1)] },
      { claimStatus: 'No Claim' }
    ];
    const s = CC.summarizeOutcomes(leads);
    ok('cash jobs, "No Claim" leads and deleted leads are not claim jobs (5 counted)', s.claimJobs === 5);
    ok('counts: 1 approved, 1 partial, 1 denied, 1 pending, 1 with no outcome logged',
      s.approved === 1 && s.partial === 1 && s.denied === 1 && s.pending === 1 && s.noOutcome === 1);
    ok('won = approved + partial (2) of 3 decided → 67%', s.won === 2 && s.decided === 3 && s.winRatePct === 67);
    ok('amounts sum the latest outcome entries, in cents', s.requestedCents === 2300000 && s.approvedCents === 1600000);
    const none = CC.summarizeOutcomes([{ jobType: 'insurance' }]);
    ok('nothing decided yet → no rate (null, not 0%)', none.winRatePct === null && none.decided === 0);
    ok('no leads at all is safe', CC.summarizeOutcomes(undefined).claimJobs === 0);
  }

  console.log('\n4. the Claim Details card');
  {
    const lead = { jobType: 'insurance', adjusterMeetingDate: '2026-08-28',
      claimEvidence: {
        dateOfLoss: { done: true, date: '2026-08-14', ref: 'https://drive.example.com/file/abc' },
        causeOfLoss: { done: true, ref: 'javascript:alert(1)' },
        productSpecs: { done: false, ref: '<img src=x onerror=alert(1)>' },
        estimateInCarrierFile: { done: true, date: '2026-08-30' } },
      carrierLog: [
        { date: '2026-08-22', kind: 'submitted', requestedCents: 1825050, note: 'Estimate & photos' },
        { date: '2026-09-10', kind: 'outcome', outcome: 'partial', approvedCents: 1500000 }] };
    W.els.insurancePanel = W.el('insurancePanel');
    W.window.ClaimPanel.render('insurancePanel', lead);
    const html = W.els.insurancePanel.innerHTML;
    const text = textOf(html);
    ok('the card shows "Claim evidence · 2 of 4" and every pillar + the checkpoint',
      text.includes('Claim evidence · 2 of 4') && ['Date of loss', 'Cause of loss', 'Product specifications', 'Detailed estimate',
        'Estimate in the carrier file before the adjuster visit'].every((l) => text.includes(l)));
    ok('the checkpoint carries the "Pending attorney" tag', /ccx-evi-tag">Pending attorney</.test(html));
    ok('a checkpoint dated after the adjuster visit says so', text.includes('Dated after the adjuster visit.'));
    ok('an https file link opens in a new tab; a javascript: "link" is only text; markup in a file note is escaped',
      html.includes('href="https://drive.example.com/file/abc" target="_blank" rel="noopener noreferrer"')
      && !/href="javascript:/i.test(html) && !html.includes('<img src=x') && html.includes('&lt;img src=x'));
    ok('the carrier log shows newest first, with amounts in dollars and the current outcome',
      text.indexOf('2026-09-10 · Outcome') !== -1 && text.indexOf('2026-09-10 · Outcome') < text.indexOf('2026-08-22 · Submitted')
      && text.includes('Requested $18,250.50') && text.includes('Approved $15,000') && html.includes('Estimate &amp; photos') && /Carrier responses <span class="ccx-out ccx-out-partial">Partial</.test(html));
    ok('the customer page card gets the Update and Log entry buttons (data-action, no inline handlers)',
      html.includes('data-action="openClaimEvidenceEditor"') && html.includes('data-action="openCarrierLogEditor"') && !/\son[a-z]+\s*=/i.test(html.replace(/&lt;img src=x onerror=alert\(1\)&gt;/g, '')));
    ok('nothing on the card says "matching", "inspection" or "assessment"', !BANNED.test(text));
    W.els.mJdInsurancePanel = W.el('mJdInsurancePanel');
    W.window.ClaimPanel.render('mJdInsurancePanel', lead);
    const mobile = W.els.mJdInsurancePanel.innerHTML;
    ok('the dashboard\'s mobile copy shows the same record read-only (no editor buttons)',
      mobile.includes('Claim evidence · 2 of 4') && !mobile.includes('openClaimEvidenceEditor') && !mobile.includes('openCarrierLogEditor'));
    W.window.ClaimPanel.render('insurancePanel', { jobType: 'insurance' });
    ok('an empty claim job shows 0 of 4 and "Nothing logged yet."', textOf(W.els.insurancePanel.innerHTML).includes('Claim evidence · 0 of 4')
      && textOf(W.els.insurancePanel.innerHTML).includes('Nothing logged yet.'));

    // Lazy: claim-core.js alone paints the card without the two blocks, asks the
    // loader for claim-evidence-log.js once, and repaints when it arrives.
    const L2 = makeWorld({ coreOnly: true, loader: true });
    L2.els.insurancePanel = L2.el('insurancePanel');
    L2.window.ClaimPanel.render('insurancePanel', lead);
    const before = L2.els.insurancePanel.innerHTML;
    ok('claim-core.js alone: the claim card paints without the evidence blocks and asks for the file',
      before.includes('Insurance Claim Details') && !before.includes('Claim evidence ·')
      && L2.loads.length === 1 && /^\/pro\/js\/claim-evidence-log\.js\?v=\d+$/.test(L2.loads[0]), JSON.stringify(L2.loads));
    L2.window.ClaimPanel.render('insurancePanel', lead);
    ok('...a second paint while it loads does not ask again', L2.loads.filter((u) => u.includes('claim-evidence-log.js')).length === 1, JSON.stringify(L2.loads));
    await new Promise((r) => setTimeout(r, 0));
    ok('...and the card repaints with both blocks once it is in', textOf(L2.els.insurancePanel.innerHTML).includes('Claim evidence · 2 of 4')
      && textOf(L2.els.insurancePanel.innerHTML).includes('Carrier responses') && L2.window.ClaimCore.summarizeOutcomes === L2.window.ClaimEvidence.summarizeOutcomes);
    const L3 = makeWorld({ coreOnly: true });
    L3.els.insurancePanel = L3.el('insurancePanel');
    L3.window.ClaimPanel.render('insurancePanel', lead);
    ok('no loader on the page: the claim card still paints (without the blocks)', L3.els.insurancePanel.innerHTML.includes('Insurance Claim Details'));
  }

  console.log('\n5. the editors write the lead doc and nothing else');
  {
    W.window._currentLead = { jobType: 'insurance', adjusterMeetingDate: '2026-08-28', claimEvidence: { dateOfLoss: { done: true, date: '2026-08-14', ref: 'Docs/a.pdf' } } };
    W.window.openClaimEvidenceEditor();
    const modal = W.els.claimEvidenceModal;
    const mtext = textOf(modal && modal.innerHTML);
    ok('the evidence editor lists the four pillars and the checkpoint with checkbox, date and file fields',
      !!modal && ['dateOfLoss', 'causeOfLoss', 'productSpecs', 'detailedEstimate', 'estimateInCarrierFile'].every((k) =>
        modal.innerHTML.includes('id="cev_done_' + k + '"') && modal.innerHTML.includes('id="cev_date_' + k + '"') && modal.innerHTML.includes('id="cev_ref_' + k + '"'))
      && mtext.includes('Pending attorney') && mtext.includes('File in the customer folder'));
    ok('a saved item opens checked with its date and file', /id="cev_done_dateOfLoss" class="ccx-evi-chk" checked/.test(modal.innerHTML)
      && modal.innerHTML.includes('value="2026-08-14"') && modal.innerHTML.includes('value="Docs/a.pdf"'));
    ok('the evidence editor says nothing banned and offers no send', !BANNED.test(mtext) && !/send|email|text the/i.test(mtext));
    const put = (id, props) => { W.els[id] = Object.assign(W.el(id), props); };
    put('cev_done_dateOfLoss', { checked: true }); put('cev_date_dateOfLoss', { value: '2026-08-14' }); put('cev_ref_dateOfLoss', { value: 'Docs/a.pdf' });
    put('cev_done_detailedEstimate', { checked: true }); put('cev_date_detailedEstimate', { value: '2026-08-22' }); put('cev_ref_detailedEstimate', { value: 'Docs/estimate.pdf' });
    W.writes.length = 0;
    await W.window.saveClaimEvidence();
    const w = W.writes[0];
    ok('Save writes one update to leads/{this customer} with only claimEvidence + updatedAt',
      W.writes.length === 1 && w.ref.col === 'leads' && w.ref.id === 'lead_test_1'
      && JSON.stringify(Object.keys(w.data).sort()) === JSON.stringify(['claimEvidence', 'updatedAt'])
      && w.data.claimEvidence.detailedEstimate.done === true && w.data.claimEvidence.causeOfLoss.done === false);
    ok('...and the card re-renders with the new count', textOf(W.els.insurancePanel.innerHTML).includes('Claim evidence · 2 of 4'));

    W.window._currentLead.carrierLog = [{ id: 'old', date: '2026-08-22', kind: 'submitted', extra: 'kept' }];
    W.window.openCarrierLogEditor();
    const lm = W.els.carrierLogModal;
    ok('the log editor offers the four entry kinds and four outcomes, amounts optional',
      !!lm && ['submitted', 'carrier_response', 'written_confirmation', 'outcome', 'approved', 'partial', 'denied', 'pending'].every((v) => lm.innerHTML.includes('value="' + v + '"'))
      && textOf(lm.innerHTML).includes('Amount requested ($, optional)') && !BANNED.test(textOf(lm.innerHTML)));
    put('clg_date', { value: '2026-09-10' }); put('clg_kind', { value: 'outcome' }); put('clg_outcome', { value: 'approved' });
    put('clg_requested', { value: '18250' }); put('clg_approved', { value: '' }); put('clg_note', { value: 'Written approval in Docs' });
    W.writes.length = 0;
    await W.window.saveCarrierLogEntry();
    const lw = W.writes[0];
    ok('Save appends one entry to carrierLog (earlier entries kept as they were) on this lead only',
      W.writes.length === 1 && lw.ref.id === 'lead_test_1' && JSON.stringify(Object.keys(lw.data).sort()) === JSON.stringify(['carrierLog', 'updatedAt'])
      && lw.data.carrierLog.length === 2 && lw.data.carrierLog[0].extra === 'kept'
      && lw.data.carrierLog[1].outcome === 'approved' && lw.data.carrierLog[1].requestedCents === 1825000 && lw.data.carrierLog[1].approvedCents === null);
    put('clg_kind', { value: 'outcome' }); put('clg_date', { value: '' });
    W.writes.length = 0; W.toasts.length = 0;
    await W.window.saveCarrierLogEntry();
    ok('a bad entry writes nothing and says why', W.writes.length === 0 && W.toasts.some((t) => t[0] === 'error'));
  }

  console.log('\n6. the win/loss summary on Reports');
  {
    W.window._leads = [
      { jobType: 'insurance', carrierLog: [{ date: '2026-09-10', kind: 'outcome', outcome: 'approved' }] },
      { jobType: 'insurance', carrierLog: [{ date: '2026-09-11', kind: 'outcome', outcome: 'denied' }] },
      { jobType: 'insurance' }];
    W.els.claimOutcomesPanel = W.el('claimOutcomesPanel');
    W.window.ClaimOutcomes.render('claimOutcomesPanel');
    const t = textOf(W.els.claimOutcomesPanel.innerHTML);
    ok('Reports shows the rate and the counts', t.includes('50%') && t.includes('Won 1 of 2 decided claims') && t.includes('No outcome logged'));
    W.window._leads.push({ jobType: 'insurance', carrierLog: [{ date: '2026-09-12', kind: 'outcome', outcome: 'partial' }] });
    W.fire('leadsChanged');
    ok('it re-renders on leadsChanged', textOf(W.els.claimOutcomesPanel.innerHTML).includes('Won 2 of 3 decided claims'));
    W.window._leads = [{ jobType: 'cash' }];
    W.window.ClaimOutcomes.render('claimOutcomesPanel');
    ok('no claim jobs → an empty state, not 0%', textOf(W.els.claimOutcomesPanel.innerHTML).includes('No claim jobs yet.'));
  }

  console.log('\n7. wiring (source)');
  {
    const dash = fs.readFileSync(path.join(ROOT, 'docs', 'pro', 'dashboard.html'), 'utf8');
    const a = dash.indexOf('<template id="tpl-view-reports">');
    const b = dash.indexOf('</template>', a);
    {
      const page = require('./lib/src-kit').parseTags(dash);
      const roi = page.byId('leadSourceROIPanel');
      let tpl = roi; while (tpl && tpl.tag !== 'template') tpl = tpl.parent;
      ok('the Reports view carries the Lead Source ROI panel it is built after, and no Claim outcomes markup (the lazy file builds it)',
        !!tpl && tpl.attr('id') === 'tpl-view-reports' && !page.byId('claimOutcomesPanel'));
    }
    {
      // claim-evidence-log.js builds the panel right after the Lead Source ROI panel, once, then fills it.
      const mk = (tag) => ({ tag, children: [], parentNode: null, className: '', id: '', innerHTML: '',
        appendChild(c) { c.parentNode = this; this.children.push(c); return c; },
        insertBefore(c, ref) { c.parentNode = this; const i = ref ? this.children.indexOf(ref) : -1; if (i < 0) this.children.push(c); else this.children.splice(i, 0, c); return c; },
        get nextSibling() { const p = this.parentNode; if (!p) return null; return p.children[p.children.indexOf(this) + 1] || null; } });
      const view = mk('div'), roiPanel = view.appendChild(mk('div')), roiBody = roiPanel.appendChild(mk('div')), next = view.appendChild(mk('div'));
      roiBody.id = 'leadSourceROIPanel';
      const built = {};
      const find = (id) => (id === 'leadSourceROIPanel' ? roiBody : built[id] || null);
      const doc = { getElementById: find, addEventListener() {},
        createElement: (t) => { const n = mk(t); Object.defineProperty(n, 'innerHTML', { get() { return this._h || ''; }, set(v) { this._h = v; if (/id="claimOutcomesPanel"/.test(v)) built.claimOutcomesPanel = this._body = this._body || mk('div'); } }); return n; } };
      const w = { _leads: [{ jobType: 'insurance', carrierLog: [{ date: '2026-09-10', kind: 'outcome', outcome: 'approved' }] }] };
      w.window = w;
      vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'docs', 'pro', 'js', 'claim-evidence-log.js'), 'utf8'), { window: w, document: doc, console: { log() {}, warn() {}, error() {} } });
      w.ClaimOutcomes.render('claimOutcomesPanel');
      const panel = view.children[1];
      ok('the lazy file builds the Claim outcomes panel right after Lead Source ROI, before what followed it',
        !!panel && panel.className === 'panel mb-lg' && view.children[2] === next && /Claim outcomes/.test(panel.innerHTML) && /id="claimOutcomesPanel"/.test(panel.innerHTML));
      ok('...and fills it', !!built.claimOutcomesPanel && textOf(built.claimOutcomesPanel.innerHTML).includes('Won 1 of 1 decided claims'));
      w.ClaimOutcomes.render('claimOutcomesPanel');
      ok('...once', view.children.length === 3);
    }
    const actions = fs.readFileSync(path.join(ROOT, 'docs', 'pro', 'js', 'dashboard-actions.js'), 'utf8');
    ok('opening Reports renders it', /ClaimOutcomes\.render\('claimOutcomesPanel'\)/.test(actions));
    ok('...after loading claim-evidence-log.js on demand', /ScriptLoader\.load\('\/pro\/js\/claim-evidence-log\.js\?v=\d+'\)/.test(actions));
    const { parseTags } = require('./lib/src-kit');
    const bootTags = ['dashboard.html', 'customer.html'].map((f) => parseTags(fs.readFileSync(path.join(ROOT, 'docs', 'pro', f), 'utf8')).$$('script[src]'))
      .reduce((all, tags) => all.concat(tags), []).filter((t) => /claim-evidence-log\.js/.test(t.attr('src')));
    ok('claim-evidence-log.js is on neither page\'s boot path (no <script> tag on the dashboard or the customer page)', bootTags.length === 0);
    // The whole file is this change's code: the pure logic, the card's blocks,
    // and the editors + Reports summary.
    const added = fs.readFileSync(LOG_PATH, 'utf8');
    ok('the new claim code sends nothing: no tel/sms/mailto links, fetch, callables or mail APIs',
      added.length > 0 && !/tel:|sms:|mailto:|fetch\(|httpsCallable|sendEmail|sendSms|addDoc\(/.test(added));
    ok('...and adds no inline handlers or inline styles', added.length > 0 && !/\son[a-z]+\s*=\s*["']|\sstyle\s*=/.test(added));
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('FAILED:\n  - ' + fails.join('\n  - ')); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });

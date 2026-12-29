/**
 * tests/claim-checkpoint-2026-12-29.test.js
 *
 * The insurance claim checkpoint (J-122, 2026-12-29):
 *   1. two fields record whether the homeowner submitted the claim and when,
 *      never inferred, blank until a person records them;
 *   2. with the company's switch on, every surface that logs NEW adjuster
 *      contact waits for both; off (every company's default) nothing changes;
 *   3. a job already on an adjuster stage keeps its history and is flagged;
 *   4. a supplement log that only ever adds, and never says who received one;
 *   5. the same record is readable through the bots' lead_detail / list_leads.
 *
 * Synthetic data only. Run: node tests/claim-checkpoint-2026-12-29.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '..');
const JS = path.join(ROOT, 'docs', 'pro', 'js');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const L = require(path.join(JS, 'claim-checkpoint-logic.js'));
const { parseTags } = require('./lib/src-kit');
const shown = []; // every piece of screen text the suite paints

let passed = 0, failed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail !== undefined ? '\n      ' + JSON.stringify(detail) : '')); }
}
const ON = { claimCheckpoint: true };
const MET = { claimSubmitted: 'yes', claimSubmittedDate: '2026-12-01' };
const text = (h) => String(h).replace(/<[^>]*>/g, ' ').replace(/&#39;/g, "'").replace(/\s+/g, ' ');

// A tiny DOM: elements by id, a parent chain for the Reports panel, change listeners.
function world(extra) {
  const els = {}, writes = [], toasts = [], saves = [];
  const mk = (id) => ({ id: id || '', innerHTML: '', value: '', checked: false, disabled: false, textContent: '', className: '', style: {}, dataset: {}, listeners: {},
    classList: { add() {}, remove() {} }, setAttribute() {}, querySelector: () => null, addEventListener(t, f) { this.listeners[t] = f; }, remove() { delete els[this.id]; } });
  const document = { getElementById: (id) => els[id] || null, createElement: () => mk(''), querySelectorAll: () => [], addEventListener() {},
    body: { appendChild: (e) => { if (e.id) els[e.id] = e; } } };
  const window = Object.assign({ document, db: {}, doc: (_d, c, id) => c + '/' + id, _customerId: 'lead1',
    updateDoc: async (ref, data) => { writes.push({ ref, data }); }, arrayUnion: (...v) => ({ union: v }), showToast: (m, k) => toasts.push([k, m]),
    NBDJurisdiction: require(path.join(JS, 'ky-insurance-law.js')) }, extra || {});
  window._saveCompanyProfile = async (o) => { saves.push(o); window._companyProfile = Object.assign({}, window._companyProfile, o); };
  const ctx = vm.createContext({ window, document, console, Promise, Date, Math, Number, String, Array, Object, JSON, isFinite, isNaN, encodeURIComponent });
  const run = (f) => vm.runInContext(read('docs', 'pro', 'js', f), ctx, { filename: f });
  return { window, document, els, mk, writes, toasts, saves, run };
}

(async () => {
  // crm-stages.js is an ES module that reads window at call time.
  global.window = { _companyProfile: null };
  const tmp = path.join(fs.mkdtempSync(path.join(require('os').tmpdir(), 'ckpt-')), 'crm-stages.mjs');
  fs.writeFileSync(tmp, read('docs', 'pro', 'js', 'crm-stages.js'));
  const CS = await import(pathToFileURL(tmp).href);
  const gate = global.window.NBDClaimGate;
  const withProfile = (p, fn) => { global.window._companyProfile = p; try { return fn(); } finally { global.window._companyProfile = null; } };

  console.log('\n1. what counts as recorded');
  ok('nothing recorded reads as not recorded, not as "no"', L.submission({ jobType: 'insurance' }).submitted === '' && L.submission({}).met === false);
  ok('Filed By, claim status, claim number and date of loss never stand in for it',
    !L.submission({ claimFiledBy: 'homeowner', claimStatus: 'Claim Filed', claimNumber: 'X1', dateOfLoss: '2026-05-01' }).met);
  ok('it takes "yes" and a real date together', L.submission(MET).met && !L.submission({ claimSubmitted: 'yes' }).met
    && !L.submission({ claimSubmittedDate: '2026-12-01' }).met && !L.submission({ claimSubmitted: 'no', claimSubmittedDate: '2026-12-01' }).met
    && !L.submission({ claimSubmitted: 'yes', claimSubmittedDate: '2026-02-31' }).met);

  console.log('\n2. the hold on new adjuster contact');
  const INS = { jobType: 'insurance', insCarrier: 'Test Mutual', stage: 'claim_filed' };
  const need = (lead) => CS.missingRequiredFields(lead);
  ok('off by default: no company is held (absent, false and the text "true" are all off)', [null, {}, { claimCheckpoint: false }, { claimCheckpoint: 'true' }].every((p) =>
    withProfile(p, () => need({ ...INS, stage: 'adjuster_meeting_scheduled' }).length === 0 && gate.hold(INS) === '' && L.hold(INS, p) === '')));
  withProfile(ON, () => {
    for (const s of ['adjuster_meeting_scheduled', 'adjuster_inspection_done']) {
      ok('on: a move to ' + s + ' asks for both fields', JSON.stringify(need({ ...INS, stage: s })) === '["claimSubmitted","claimSubmittedDate"]', need({ ...INS, stage: s }));
      ok('...and goes through once they are recorded', need({ ...INS, ...MET, stage: s }).length === 0);
    }
    ok('"no" still holds', need({ ...INS, claimSubmitted: 'no', claimSubmittedDate: '', stage: 'adjuster_meeting_scheduled' }).includes('claimSubmitted'));
    ok('a job with no carrier is asked for the carrier (as before) and both fields', JSON.stringify(need({ stage: 'adjuster_meeting_scheduled' })) === '["insCarrier","claimSubmitted","claimSubmittedDate"]', need({ stage: 'adjuster_meeting_scheduled' }));
    ok('no other stage asks for them', ['contacted', 'inspected', 'claim_filed', 'scope_received', 'supplement_requested', 'crew_scheduled', 'closed', 'lost']
      .every((s) => !need({ ...INS, stage: s }).some((f) => /^claimSubmitted/.test(f))));
    ok('each new adjuster entry is held: meeting date, claim status, both claim steps, both stages',
      [{ adjusterMeetingDate: '2026-12-30' }, { claimStatus: 'Adjuster Scheduled' }, { claimStage: 'adjuster_scheduled' }, { claimStage: 'adjuster_visit' },
        { stage: 'adjuster_meeting_scheduled' }, { stage: 'adjuster_inspection_done' }].every((p) => gate.holdFor(INS, p) === L.HOLD_TEXT));
    const was = { ...INS, stage: 'adjuster_meeting_scheduled', claimStatus: 'Adjuster Scheduled', adjusterMeetingDate: '2026-07-08' };
    ok('saving other details on a job that already has them is not held', gate.holdFor(was, { ...was, claimNumber: 'X2' }) === '');
    ok('clearing a meeting date is not held', gate.holdFor(was, { adjusterMeetingDate: '' }) === '');
    ok('recording the date in the same save lifts it', gate.holdFor(INS, { adjusterMeetingDate: '2026-12-30', ...MET }) === '');
    ok('the browser gate and the shared rule give the same answer', [{}, INS, MET, { claimSubmitted: 'no' }, { claimSubmitted: 'yes' }, { ...MET, claimSubmitted: 'no' }]
      .every((l) => gate.hold(l) === L.hold(l, ON)));
  });

  console.log('\n3. the stage sheet');
  const Sheet = require(path.join(JS, 'stage-gate-sheet.js'));
  const F = Sheet.planFields(INS, ['claimSubmitted', 'claimSubmittedDate'], {});
  const build = (v) => Sheet.buildPatch(INS, 'adjuster_meeting_scheduled', F, v, { missingFn: (l) => withProfile(ON, () => need(l)) });
  ok('Yes plus a date saves both', build(MET).ok && JSON.stringify(build(MET).patch) === JSON.stringify(MET), build(MET));
  ok('"Not yet" saves nothing and says why', !build({ claimSubmitted: 'no' }).ok && /^New adjuster contact can.t be logged until the homeowner submits the claim\.$/.test(build({ claimSubmitted: 'no' }).error));
  ok('no answer, no date and a future date are refused', !build({}).ok && !build({ claimSubmitted: 'yes' }).ok && !build({ claimSubmitted: 'yes', claimSubmittedDate: '2999-01-01' }).ok);

  console.log('\n4. the Claim Details editor and the claim steps');
  {
    const W = world({ _companyProfile: ON, NBDClaimGate: { holdFor: (a, b) => withProfile(ON, () => gate.holdFor(a, b)), hold: (a) => withProfile(ON, () => gate.hold(a)) }, _currentLead: { ...INS } });
    W.run('claim-core.js');
    const fill = (v) => ['clmStatus', 'clmSubmitted', 'clmSubmittedDate', 'clmAdjMeetDate', 'clmAdjMeetStart', 'clmNumber'].forEach((id) => { W.els[id] = Object.assign(W.mk(id), { value: v[id] || '' }); });
    fill({ clmStatus: 'Claim Filed', clmAdjMeetDate: '2026-12-30' });
    await W.window.saveClaimEdits();
    ok('an adjuster meeting with no claim date is not saved', W.writes.length === 0 && W.toasts.some((t) => t[1] === L.HOLD_TEXT), W.toasts);
    fill({ clmStatus: 'Claim Filed', clmSubmittedDate: '2026-12-01' });
    await W.window.saveClaimEdits();
    ok('a date without Yes is not saved', W.writes.length === 0);
    fill({ clmStatus: 'Claim Filed', clmSubmitted: 'yes', clmSubmittedDate: '2999-01-01' });
    await W.window.saveClaimEdits();
    ok('a future date is not saved', W.writes.length === 0);
    fill({ clmStatus: 'Adjuster Scheduled', clmSubmitted: 'yes', clmSubmittedDate: '2026-12-01', clmAdjMeetDate: '2026-12-30' });
    await W.window.saveClaimEdits();
    ok('with both recorded it saves them and the meeting together', W.writes.length === 1 && W.writes[0].data.claimSubmitted === 'yes'
      && W.writes[0].data.claimSubmittedDate === '2026-12-01' && W.writes[0].data.adjusterMeetingDate === '2026-12-30');
    W.els.insurancePanel = W.mk('insurancePanel');
    const show = (l) => { W.window.ClaimPanel.render('insurancePanel', l); return text(W.els.insurancePanel.innerHTML); };
    ok('the card says Not recorded, Not yet, or the date', /Homeowner Submitted Claim Not recorded/.test(show({ claimFiledBy: 'homeowner' }))
      && /Homeowner Submitted Claim Not yet/.test(show({ claimSubmitted: 'no' })) && /Homeowner Submitted Claim Yes, 2026-12-01/.test(show(MET)));
    W.run('insurance-claim.js');
    const at = (l) => { W.window.getDoc = async () => ({ exists: () => true, data: () => l }); W.writes.length = 0; return W.window.InsuranceClaim.advanceClaimStage('lead1'); };
    const r = await at({ claimStage: 'claim_filed' });
    ok('Advance to Adjuster Scheduled is held and writes nothing', r && r.hold === L.HOLD_TEXT && W.writes.length === 0, r);
    ok('...and goes through with the date', (await at({ claimStage: 'claim_filed', ...MET })) === true && W.writes.length === 1);
    ok('a claim already past the adjuster steps still advances', (await at({ claimStage: 'adjuster_visit' })) === true);
  }

  console.log('\n5. the other places a person logs adjuster contact');
  {
    const src = (f) => read('docs', 'pro', 'js', f);
    const added = [];
    const W = world({ NBDLeadEvents: { add: async (id) => added.push(id) }, NBDClaimGate: { hold: (l) => L.hold(l, ON) } });
    W.run('next-step-actions.js');
    const NA = W.window.NBDNextStepActions;
    let said = '';
    await NA.addEvent({ leadId: 'a', lead: INS }, '2026-12-30T10:00', 'meet_adjuster').catch((e) => { said = e.message; });
    ok('"Set adjuster meeting" on a call is held', said === L.HOLD_TEXT && added.length === 0);
    await NA.addEvent({ leadId: 'a', lead: { ...INS, ...MET } }, '2026-12-30T10:00', 'meet_adjuster');
    await NA.addEvent({ leadId: 'b', lead: INS }, '2026-12-30T10:00', 'schedule_inspection');
    ok('...not with the date, and never a roof check', added.join() === 'a,b');
    ok('Add Event holds an adjuster meeting', /adjuster[\s\S]{0,200}NBDClaimGate\.hold\(window\._currentLead\)/.test(src('customer-tasks-ui.js')));
    ok('the lead form checks before it saves', src('crm-leads.js').indexOf('NBDClaimGate?.holdFor(_priorLead, _leadPayload)') < src('crm-leads.js').indexOf('const _savedId = await window._saveLead(_leadPayload)'));
    ok('the server holds a call note\'s adjuster meeting the same way', /fieldKey === 'adjusterMeetingYmd'\) \{[\s\S]{0,200}ClaimCheckpoint\.hold\(g\.lead/.test(read('functions', 'call-brief.js')));
    const ids = parseTags(read('docs', 'pro', 'dashboard.html')).$$('[id]').map((t) => t.attr('id'));
    ok('the lead form has both boxes, and editing a lead fills them', ids.includes('lClaimSubmitted') && ids.includes('lClaimSubmittedDate')
      && /setV\('lClaimSubmitted', l\.claimSubmitted[\s\S]{0,80}setV\('lClaimSubmittedDate', l\.claimSubmittedDate/.test(src('crm-portal-bridge.js')));
    ok('a second job never borrows the first job\'s claim date or log', ['claimSubmitted', 'claimSubmittedDate', 'supplementLog']
      .every((f) => require('../functions/jobs-logic').JOB_FIELDS.includes(f)));
  }

  console.log('\n6. jobs already past the step');
  const OLD = Object.freeze({ id: 'old1', firstName: 'Test', lastName: 'Homeowner', jobType: 'insurance', stage: 'supplement_requested',
    stageHistory: Object.freeze([{ from: 'claim_filed', to: 'adjuster_meeting_scheduled', timestamp: '2026-07-09T01:30:00.000Z' }, { from: 'adjuster_meeting_scheduled', to: 'supplement_requested', timestamp: '2026-07-10T15:00:00.000Z' }]) });
  ok('its adjuster history is read, on the company\'s own day', JSON.stringify(L.adjusterActivity(OLD, 'America/New_York')) === '[{"what":"Moved to Adjuster Mtg","date":"2026-07-08"}]', L.adjusterActivity(OLD, 'America/New_York'));
  ok('it is flagged, and nothing on it changes (the record is frozen here)', L.flagOf(OLD) === 'adjuster_contact_no_claim_date');
  ok('recording the date clears the flag', L.flagOf({ ...OLD, ...MET }) === '');
  const rows = L.report([OLD, { id: 'n1', firstName: 'New', jobType: 'insurance', stage: 'inspected' }, { id: 'c1', jobType: 'cash', stage: 'negotiating' },
    { id: 'cc', jobType: 'cash', stage: 'estimate_sent_cash', claimNumber: 'T-1' }, { id: 'x1', jobType: 'insurance', stage: 'closed' }, { id: 'x2', jobType: 'insurance', stage: 'lost' },
    { id: 'x3', jobType: 'insurance', stage: 'custom_gone', stageRole: 'lost' }, { id: 'x4', jobType: 'insurance', stage: 'new', deleted: true }, { id: 'm1', jobType: 'insurance', stage: 'inspected', ...MET }]);
  ok('the list has open insurance jobs without a date only, adjuster contact first; a cash-stage job with a claim on file counts',
    rows.map((r) => r.leadId).sort().join() === 'cc,n1,old1' && rows[0].leadId === 'old1', rows.map((r) => r.leadId));

  console.log('\n7. the supplement log');
  const CTX = { today: '2026-12-29', nowMs: 1, by: 'u1' };
  const e1 = L.buildEntry({ kind: 'submission', date: '2026-12-10', ref: 'EST-12', docsRef: 'Photos/layers' }, CTX).entry;
  const e2 = L.buildEntry({ kind: 'resubmission', date: '2026-12-20', ref: 'EST-12 v2', copyDate: '2026-12-21' }, { ...CTX, nowMs: 2 }).entry;
  ok('an entry keeps the kind, date, reference, documentation and copy date', e1.kind === 'submission' && e1.date === '2026-12-10' && e1.ref === 'EST-12' && e1.docsRef === 'Photos/layers' && e1.copyDate === '' && e2.copyDate === '2026-12-21');
  ok('no field says who received it', !Object.keys(e1).some((k) => /recipient|sentTo|to$|carrier|adjuster/i.test(k)) && !/recipient|sent to|adjuster|carrier|insurer/i.test(JSON.stringify(L.KINDS)));
  ok('no kind, no date, no reference, an unreal copy date and a future date are refused',
    [{ date: '2026-12-10', ref: 'x' }, { kind: 'submission', ref: 'x' }, { kind: 'submission', date: '2026-12-10' }, { kind: 'submission', date: '2026-12-10', ref: 'x', copyDate: '2026-02-31' },
      { kind: 'submission', date: '2027-01-01', ref: 'x' }].every((f) => !!L.buildEntry(f, CTX).error));
  {
    const W = world({ _currentLead: { ...INS, supplementLog: [e1] }, _companyProfile: ON, _userClaims: { role: 'company_admin' }, _user: { uid: 'u1' } });
    W.run('claim-core.js'); W.run('claim-checkpoint-logic.js'); W.run('claim-checkpoint.js');
    const card = text(W.window.NBDClaimCheckpoint.blocks(OLD, true));
    ok('the card says contact is on hold and lists what is already there', /Adjuster contact on hold/.test(card) && /Already on this job: Moved to Adjuster Mtg \(2026-07-08\)\. That history stays as it is\./.test(card), card);
    ok('no hold notice once the date is in', !/on hold/.test(W.window.NBDClaimCheckpoint.blocks({ ...OLD, ...MET }, true)));
    ok('the read-only copy has no buttons', !/<button/.test(W.window.NBDClaimCheckpoint.blocks(OLD, false)));
    W.window.openSupplementLogEditor();
    shown.push(W.els.supplementLogModal.innerHTML);
    ok('the form offers "resubmitted" once one is logged', /value="resubmission" selected/.test(W.els.supplementLogModal.innerHTML));
    Object.entries({ slg_kind: 'resubmission', slg_date: '2026-12-20', slg_ref: '<b>EST-12</b>', slg_docs: '', slg_copy: '', slg_note: '' }).forEach(([id, value]) => { W.els[id] = Object.assign(W.mk(id), { value }); });
    await W.window.saveSupplementLogEntry();
    const w = W.writes[0];
    ok('saving only ADDS to the log (arrayUnion), so an earlier entry is never rewritten', W.writes.length === 1 && w.ref === 'leads/lead1'
      && Object.keys(w.data).sort().join() === 'supplementLog,updatedAt' && w.data.supplementLog.union.length === 1 && w.data.supplementLog.union[0].kind === 'resubmission');
    const logHtml = W.window.NBDClaimCheckpoint.blocks(W.window._currentLead, true);
    ok('both entries show, and typed text is escaped', /Supplement log · 2/.test(logHtml) && /EST-12</.test(logHtml) && !/<b>EST/.test(logHtml));

    // Reports
    const view = { children: [], insertBefore(n) { this.children.push(n); } };
    W.els.claimOutcomesPanel = Object.assign(W.mk('claimOutcomesPanel'), { parentNode: { parentNode: view, nextSibling: null } });
    const realCreate = W.document.createElement;
    W.document.createElement = () => { const n = realCreate(); Object.defineProperty(n, 'innerHTML', { get() { return this.h || ''; }, set(v) { this.h = v; if (/id="claimCheckpointPanel"/.test(v)) W.els.claimCheckpointPanel = W.mk('claimCheckpointPanel'); } }); return n; };
    shown.push(W.window.NBDClaimCheckpoint.blocks(OLD, true), logHtml);
    W.window._leads = [OLD, { id: 'n1', firstName: 'New', jobType: 'insurance', stage: 'inspected' }];
    W.window.NBDClaimCheckpoint.renderReport();
    const P = W.els.claimCheckpointPanel;
    ok('Reports lists the jobs by lead ID with the adjuster flag', view.children.length === 1 && /no claim date: 2/.test(text(P.innerHTML)) && /Lead ID old1/.test(text(P.innerHTML)) && /customer\.html\?id=old1/.test(P.innerHTML));
    shown.push(P.innerHTML);
    await P.listeners.change({ target: { id: 'claimCheckpointSwitch', checked: false } });
    shown.push(P.innerHTML);
    ok('the owner\'s switch saves one company setting; off lists and flags nothing', JSON.stringify(W.saves) === '[{"claimCheckpoint":false}]' && !/Lead ID/.test(P.innerHTML) && /Nothing is held/.test(P.innerHTML));
    W.window._userClaims = { role: 'sales_rep', companyId: 'c1' };
    await P.listeners.change({ target: { id: 'claimCheckpointSwitch', checked: true } });
    ok('a rep cannot flip it', W.saves.length === 1 && /disabled/.test(P.innerHTML));
  }

  console.log('\n8. the bots\' read tools');
  {
    const A = require('../functions/agent-mcp-logic');
    const v = A.claimView({ ...OLD, claimNumber: 'SECRET-9', supplementLog: [{ ...e1, note: 'call 513-555-0142' }] }, 'America/New_York', ON);
    ok('lead_detail carries the answer, the flag, the contact on file and the log', v.homeowner_submitted_claim === 'not_recorded' && v.claim_submitted_date === null && v.checkpoint_on === true
      && v.flag === 'adjuster_contact_no_claim_date' && v.adjuster_contact_on_file[0].date === '2026-07-08' && v.supplement_log[0].untrusted_reference === 'EST-12', v);
    ok('...never the claim number or a phone number', !/SECRET-9|555-0142/.test(JSON.stringify(v)));
    ok('a job with no claim has none', A.claimView({ id: 'c', jobType: 'cash', stage: 'new' }, 'America/New_York', ON) === null);
    const list = (on) => A.listLeadsPage([OLD, { id: 'c', jobType: 'cash', stage: 'new' }], {}, 1, 'co', 'America/New_York', on).customers;
    ok('list_leads flags the job only for a company with the checkpoint on', list(true).filter((r) => r.claim_flag).map((r) => r.lead_id).join() === 'old1' && !list(false).some((r) => 'claim_flag' in r));
  }

  console.log('\n9. the file itself');
  ok('the browser and server copies are byte-identical', read('docs', 'pro', 'js', 'claim-checkpoint-logic.js') === read('functions', 'claim-checkpoint-logic.js'));
  {
    const ui = read('docs', 'pro', 'js', 'claim-checkpoint.js');
    ok('it sends nothing: no tel/sms/mailto, fetch, callables or mail', !/tel:|sms:|mailto:|fetch\(|httpsCallable|sendEmail|sendSms/.test(ui));
    ok('no inline handlers or styles', !/\son[a-z]+\s*=\s*["']|\sstyle\s*=/.test(ui));
    ok('no "matching", no promise about the claim, in anything it shows', shown.length > 4 && !/\bmatching\b|we (will )?(handle|negotiate|manage)|guarantee|will be paid/i.test(shown.join(' ') + JSON.stringify(L.KINDS) + L.HOLD_TEXT));
    ok('neither new file is on a page\'s boot path', ['dashboard.html', 'customer.html'].every((f) => !parseTags(read('docs', 'pro', f)).$$('script[src]').some((t) => /claim-checkpoint/.test(t.attr('src')))));
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('FAILED:\n  - ' + fails.join('\n  - ')); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });

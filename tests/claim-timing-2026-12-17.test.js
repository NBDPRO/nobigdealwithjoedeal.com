/**
 * tests/claim-timing-2026-12-17.test.js
 *
 * Game plan row 23 (Joe, 2026-12-17): on an insurance job, our estimate is
 * in the carrier file before the adjuster visit, delivered within 2-3 days
 * of the roof check. The Claim Details card (docs/pro/js/claim-core.js) gets
 * a "Claim timing" strip, built by docs/pro/js/claim-timing.js and loaded on
 * first use (not at boot):
 *   - four dates: roof check done, adjuster visit scheduled for (the claim's
 *     existing adjusterMeetingDate), our estimate delivered to the homeowner,
 *     the homeowner says it went into the carrier file;
 *   - "estimate due" = roof check + 3 days;
 *   - attention when the estimate isn't delivered by day 3, or the adjuster
 *     visit comes before the estimate is delivered;
 *   - existing claim records are read where they exist (claim workflow
 *     history, appointmentHeldAt, the evidence checklist's carrier-file date),
 *     new optional fields (lead.claimTiming) are written only when the rep
 *     enters or changes a date;
 *   - internal only: nothing customer-facing, nothing drafted or sent.
 *
 * Synthetic data only. Run: node tests/claim-timing-2026-12-17.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { parseTags, cssRule } = require('./lib/src-kit');

const ROOT = path.join(__dirname, '..');
const CORE_PATH = path.join(ROOT, 'docs', 'pro', 'js', 'claim-core.js');
const TIMING_PATH = path.join(ROOT, 'docs', 'pro', 'js', 'claim-timing.js');
const CSS_PATH = path.join(ROOT, 'docs', 'pro', 'css', 'claim-timing.css');

let passed = 0, failed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail ? '\n      ' + detail : '')); }
}

// A tiny DOM: elements by id, createElement + body.appendChild.
function makeWorld(opts) {
  const o = opts || {};
  const els = {};
  function el(id) {
    return { id: id || '', innerHTML: '', value: '', disabled: false, textContent: '', className: '',
      classList: { add() {}, remove() {} }, remove() { if (this.id) delete els[this.id]; } };
  }
  const document = {
    getElementById: (id) => els[id] || null,
    createElement: () => el(''),
    body: { appendChild: (e) => { if (e.id) els[e.id] = e; } },
    addEventListener: () => {}
  };
  const writes = [];
  const toasts = [];
  const calls = [];
  const window = {
    document,
    db: { name: 'db' },
    doc: (db, col, id) => ({ col, id }),
    updateDoc: async (ref, data) => { writes.push({ ref, data }); },
    showToast: (m, k) => toasts.push([k, m]),
    fetch: () => { calls.push('fetch'); return Promise.resolve(); },
    _customerId: 'lead_test_1',
    _companyProfile: o.tz ? { timeZone: o.tz } : undefined
  };
  if (o.today) window.__claimTimingToday = o.today; // test seam: a fixed "today" (YYYY-MM-DD)
  const sandbox = { window, document, console, Date, Math, Number, String, Array, Object, JSON, isFinite, isNaN, Promise, Intl };
  const loads = [];
  const ctx = vm.createContext(sandbox);
  if (o.loader) {
    window.ScriptLoader = { load: (url) => {
      loads.push(url);
      if (/claim-timing\.js/.test(url)) vm.runInContext(fs.readFileSync(TIMING_PATH, 'utf8'), ctx, { filename: 'claim-timing.js' });
      return Promise.resolve();
    } };
  }
  vm.runInContext(fs.readFileSync(CORE_PATH, 'utf8'), ctx, { filename: 'claim-core.js' });
  if (!o.coreOnly) vm.runInContext(fs.readFileSync(TIMING_PATH, 'utf8'), ctx, { filename: 'claim-timing.js' });
  return { window, document, els, el, writes, toasts, loads, calls };
}

function textOf(html) { return String(html).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' '); }
const BANNED = /\bmatching\b|\binspections?\b|\bassessments?\b/i;
const tick = () => new Promise((r) => setTimeout(r, 0));

(async () => {
  const W = makeWorld();
  const T = W.window.ClaimTiming;

  console.log('\n1. date math');
  ok('the module loads and exposes ClaimTiming', !!T && typeof T.evaluate === 'function');
  ok('the estimate is due 3 days after the roof check', T.DUE_DAYS === 3 && T.addDays('2026-12-16', 3) === '2026-12-19');
  ok('due date crosses a month and a year', T.addDays('2026-11-29', 3) === '2026-12-02' && T.addDays('2026-12-30', 3) === '2027-01-02');
  ok('day difference counts calendar days', T.diffDays('2026-12-17', '2026-12-19') === 2 && T.diffDays('2026-12-20', '2026-12-19') === -1);
  ok('only real YYYY-MM-DD dates pass', T.cleanYmd('2026-02-30') === '' && T.cleanYmd('12/16/2026') === '' && T.cleanYmd(' 2026-12-16 ') === '2026-12-16');
  ok('a timestamp is read as a day in the company time zone (late evening Eastern stays that day)',
    T.msToYmd(Date.parse('2026-12-17T03:30:00Z'), 'America/New_York') === '2026-12-16');

  console.log('\n2. estimate due rules');
  const lead = (t, extra) => Object.assign({ claimTiming: t || {} }, extra || {});
  let e = T.evaluate(lead({}), '2026-12-17');
  ok('no roof check: no due date, no attention', e.due === '' && e.attention === false && /record the roof check/i.test(e.status));
  e = T.evaluate(lead({ roofCheckDate: '2026-12-16' }), '2026-12-17');
  ok('roof check Dec 16, today Dec 17: due Dec 19, 2 days left, no attention',
    e.due === '2026-12-19' && e.daysLeft === 2 && !e.late && !e.attention && /2 days left/.test(e.status));
  e = T.evaluate(lead({ roofCheckDate: '2026-12-16' }), '2026-12-19');
  ok('on day 3 with nothing delivered: due today, not yet attention', e.daysLeft === 0 && !e.late && !e.attention && /due today/i.test(e.status));
  e = T.evaluate(lead({ roofCheckDate: '2026-12-16' }), '2026-12-20');
  ok('day 4 with nothing delivered: late, attention, "1 day overdue"', e.late && e.attention && e.daysLeft === -1 && /1 day overdue/.test(e.status));
  e = T.evaluate(lead({ roofCheckDate: '2026-12-16', estimateDeliveredDate: '2026-12-19' }), '2026-12-28');
  ok('delivered on day 3: on time, no attention', !e.late && !e.attention && /on time/.test(e.status) && e.daysLeft === null);
  e = T.evaluate(lead({ roofCheckDate: '2026-12-16', estimateDeliveredDate: '2026-12-21' }), '2026-12-28');
  ok('delivered on day 5: 2 days late, attention', e.late && e.attention && e.lateBy === 2 && /2 days late/.test(e.status));

  console.log('\n3. adjuster visit before the estimate');
  e = T.evaluate(lead({ roofCheckDate: '2026-12-10', estimateDeliveredDate: '2026-12-12' }, { adjusterMeetingDate: '2026-12-15' }), '2026-12-17');
  ok('estimate delivered before the adjuster visit: no attention', !e.adjusterFirst && !e.attention && e.adjusterVisit.date === '2026-12-15');
  e = T.evaluate(lead({ roofCheckDate: '2026-12-10', estimateDeliveredDate: '2026-12-13' }, { adjusterMeetingDate: '2026-12-12' }), '2026-12-17');
  ok('adjuster visit before the estimate was delivered: attention, even when delivered on time',
    e.adjusterFirst && e.attention && !e.late && e.warnings.some((w) => /came before the estimate was delivered/.test(w)));
  e = T.evaluate(lead({ roofCheckDate: '2026-12-16' }, { adjusterMeetingDate: '2026-12-18' }), '2026-12-17');
  ok('adjuster visit set before the due date, estimate not delivered: attention ahead of time',
    e.adjusterFirst && e.attention && !e.late && e.warnings.some((w) => /before the visit/.test(w)));
  e = T.evaluate(lead({ roofCheckDate: '2026-12-16' }, { adjusterMeetingDate: '2026-12-30' }), '2026-12-17');
  ok('adjuster visit after the due date, estimate not delivered yet, still in time: no attention', !e.adjusterFirst && !e.attention);
  e = T.evaluate(lead({}, { adjusterMeetingDate: '2026-12-15' }), '2026-12-17');
  ok('adjuster visit passed, no estimate delivered, no roof check recorded: attention', e.adjusterFirst && e.attention && e.due === '');
  e = T.evaluate(lead({}, { adjusterMeetingDate: '2026-12-17' }), '2026-12-17');
  ok('adjuster visit today, estimate not delivered: attention', e.adjusterFirst && e.attention);
  e = T.evaluate(lead({ estimateDeliveredDate: '2026-12-17' }, { adjusterMeetingDate: '2026-12-17' }), '2026-12-17');
  ok('delivered the same day as the visit is not "before"', !e.adjusterFirst);

  console.log('\n4. existing claim records');
  const hist = [{ stage: 'documentation', timestamp: '2026-12-15T22:00:00.000Z' }, { stage: 'claim_filed', timestamp: '2026-12-16T15:00:00.000Z' }];
  e = T.evaluate({ claimHistory: hist }, '2026-12-17', 'America/New_York');
  ok('roof check read from the claim workflow: the move past Initial Inspection (Eastern day)',
    e.roofCheck.date === '2026-12-15' && e.roofCheck.source === 'workflow' && e.due === '2026-12-18');
  e = T.evaluate({ appointmentHeldAt: { toMillis: () => Date.parse('2026-12-14T16:00:00Z') } }, '2026-12-17');
  ok('roof check read from the appointment-held stamp when there is no workflow record',
    e.roofCheck.date === '2026-12-14' && e.roofCheck.source === 'stage');
  e = T.evaluate({ claimHistory: hist, claimTiming: { roofCheckDate: '2026-12-13' } }, '2026-12-17');
  ok('a date the rep recorded wins over the workflow record', e.roofCheck.date === '2026-12-13' && e.roofCheck.source === 'recorded');
  e = T.evaluate({ inspectionDate: '2026-12-12' }, '2026-12-17');
  ok('a booked roof check is only a hint: it does not start the count', e.roofCheck.date === '' && e.booked === '2026-12-12' && e.due === '');
  e = T.evaluate({ claimEvidence: { estimateInCarrierFile: { done: true, date: '2026-12-14', ref: '' } } }, '2026-12-17');
  ok('carrier-file date read from the claim evidence checklist when there is one', e.carrierFile.date === '2026-12-14' && e.carrierFile.source === 'evidence');
  e = T.evaluate({ claimEvidence: { estimateInCarrierFile: { done: false, date: '2026-12-14' } } }, '2026-12-17');
  ok('an unticked checklist line is not read as in the carrier file', e.carrierFile.date === '');
  e = T.evaluate({ claimTiming: { carrierFileDate: '2026-12-16' }, claimEvidence: { estimateInCarrierFile: { done: true, date: '2026-12-14' } } }, '2026-12-17');
  ok('the date recorded on the strip wins over the checklist', e.carrierFile.date === '2026-12-16' && e.carrierFile.source === 'recorded');
  e = T.evaluate({ adjusterMeetingDate: '2026-12-18', adjusterMeetingStart: '10:00' }, '2026-12-17');
  ok('the adjuster visit is the claim editor\'s existing Meeting Date', e.adjusterVisit.date === '2026-12-18' && e.adjusterVisit.start === '10:00');

  console.log('\n5. what Save writes');
  let r = T.buildUpdate({ roofCheckDate: '', estimateDeliveredDate: '', carrierFileDate: '' }, {}, '2026-12-17', 1781000000000);
  ok('nothing entered: no write', r.unchanged === true && !r.patch);
  r = T.buildUpdate({ roofCheckDate: '2026-12-16', estimateDeliveredDate: '', carrierFileDate: '' }, {}, '2026-12-17', 1781000000000);
  ok('one date entered: writes claimTiming with that date only (+ updatedAtMs)',
    r.patch && JSON.stringify(r.patch.claimTiming) === JSON.stringify({ roofCheckDate: '2026-12-16', updatedAtMs: 1781000000000 }));
  ok('the patch touches nothing but claimTiming and updatedAt', r.patch && Object.keys(r.patch).sort().join(',') === 'claimTiming,updatedAt');
  r = T.buildUpdate({ roofCheckDate: '2026-12-16', estimateDeliveredDate: '', carrierFileDate: '' }, { claimTiming: { roofCheckDate: '2026-12-16' } }, '2026-12-17', 1);
  ok('the same dates saved again: no write', r.unchanged === true);
  r = T.buildUpdate({ roofCheckDate: '', estimateDeliveredDate: '2026-12-18', carrierFileDate: '' }, { claimTiming: { roofCheckDate: '2026-12-16' } }, '2026-12-18', 2);
  ok('clearing a date the rep recorded drops it, adding another keeps the map tidy',
    r.patch && JSON.stringify(r.patch.claimTiming) === JSON.stringify({ estimateDeliveredDate: '2026-12-18', updatedAtMs: 2 }));
  r = T.buildUpdate({ roofCheckDate: '2026-12-20', estimateDeliveredDate: '', carrierFileDate: '' }, {}, '2026-12-17', 1);
  ok('a date later than today is refused', !!r.error && /later than today/.test(r.error));
  r = T.buildUpdate({ roofCheckDate: 'soon', estimateDeliveredDate: '', carrierFileDate: '' }, {}, '2026-12-17', 1);
  ok('a date that is not a real date is refused', !!r.error);
  r = T.buildUpdate({ roofCheckDate: '', estimateDeliveredDate: '', carrierFileDate: '' }, { claimHistory: hist }, '2026-12-17', 1);
  ok('a date read from the workflow is not written back unless the rep enters it', r.unchanged === true);

  console.log('\n6. the strip on the card');
  W.els.insurancePanel = W.el('insurancePanel');
  const L1 = { claimTiming: { roofCheckDate: '2026-12-10' }, adjusterMeetingDate: '2026-12-12', claimNumber: 'CLM-T1' };
  let html = T.stripHtml(L1, true, '2026-12-17');
  ok('strip is titled "Claim timing" and lists the four dates',
    /Claim timing/.test(html) && /Roof check done/.test(html) && /Adjuster visit/.test(html) && /Estimate delivered to the homeowner/.test(html) && /carrier file/.test(html));
  ok('late + adjuster first: the strip is attention-coloured', /data-claim-timing/.test(html) && /ctm-attn/.test(html));
  ok('the editable strip has its Record dates button (customer page data-action delegate)', /data-action="openClaimTimingEditor"/.test(html));
  ok('the read-only copy (dashboard phone sheet) has no button', !/data-action=/.test(T.stripHtml(L1, false, '2026-12-17')));
  html = T.stripHtml({ claimTiming: { roofCheckDate: '2026-12-16' } }, true, '2026-12-17');
  ok('in time: no attention colour', !/ctm-attn/.test(html) && /2 days left/.test(html));
  html = T.stripHtml({ claimTiming: { roofCheckDate: '2026-12-16' }, adjusterMeetingDate: '<img src=x>' }, true, '2026-12-17');
  ok('a stored value is escaped, never markup', !/<img/.test(html));
  const allText = [
    T.stripHtml({}, true, '2026-12-17'), T.stripHtml(L1, true, '2026-12-17'), T.stripHtml({ inspectionDate: '2026-12-12' }, true, '2026-12-17'),
    T.stripHtml({ claimHistory: hist, claimEvidence: { estimateInCarrierFile: { done: true, date: '2026-12-14' } } }, true, '2026-12-17'),
    T.stripHtml({ claimTiming: { roofCheckDate: '2026-12-10', estimateDeliveredDate: '2026-12-20' } }, true, '2026-12-28'),
    T.stripHtml({ claimTiming: { roofCheckDate: '2026-12-16' } }, true, '2026-12-19'),
    T.stripHtml({ claimTiming: { roofCheckDate: '2026-12-16' } }, true, '2026-12-17')
  ].map(textOf).join(' ');
  ok('no "matching", "inspection" or "assessment" anywhere on the strip', !BANNED.test(allText));
  const stripTags = parseTags(T.stripHtml(L1, true, '2026-12-17')).all;
  ok('no inline style attributes or on*= handlers on the strip',
    stripTags.length > 5 && stripTags.every((t) => !t.has('style') && Object.keys(t.attrs).every((k) => !/^on/i.test(k))));

  console.log('\n7. editor: writes only the lead doc, only on Save');
  W.window._currentLead = { claimTiming: {}, adjusterMeetingDate: '2026-12-20' };
  W.window.__claimTimingToday = '2026-12-17';
  W.window.openClaimTimingEditor();
  const modal = W.els.claimTimingModal;
  const modalText = textOf(modal ? modal.innerHTML : '');
  ok('the editor has no banned word', !BANNED.test(modalText));
  const modalTags = modal ? parseTags(modal.innerHTML).all : [];
  ok('the editor has no inline style or on*= handler, and its date inputs are type="date"',
    modalTags.every((t) => !t.has('style') && Object.keys(t.attrs).every((k) => !/^on/i.test(k)))
    && modalTags.filter((t) => t.tag === 'input').length === 3 && modalTags.filter((t) => t.tag === 'input').every((t) => t.attr('type') === 'date'));
  ok('the editor opens with three date fields and the adjuster date read-only',
    !!modal && /id="ctmRoofCheck"/.test(modal.innerHTML) && /id="ctmDelivered"/.test(modal.innerHTML) && /id="ctmCarrierFile"/.test(modal.innerHTML)
    && !/id="ctmAdjuster"/.test(modal.innerHTML) && /✎ Edit/.test(modal.innerHTML));
  ok('opening the editor writes nothing', W.writes.length === 0);
  ['ctmRoofCheck', 'ctmDelivered', 'ctmCarrierFile', 'ctmSaveBtn'].forEach((id) => { W.els[id] = W.el(id); });
  W.els.ctmRoofCheck.value = '2026-12-16';
  await W.window.saveClaimTiming();
  ok('Save writes one update to leads/<id> with claimTiming and updatedAt',
    W.writes.length === 1 && W.writes[0].ref.col === 'leads' && W.writes[0].ref.id === 'lead_test_1'
    && W.writes[0].data.claimTiming.roofCheckDate === '2026-12-16' && Object.keys(W.writes[0].data).sort().join(',') === 'claimTiming,updatedAt');
  ok('the local lead is updated so the card repaints from it', W.window._currentLead.claimTiming.roofCheckDate === '2026-12-16');
  ok('nothing is fetched or sent', W.calls.length === 0);
  W.els.ctmRoofCheck.value = '2026-12-16';
  await W.window.saveClaimTiming();
  ok('saving the same dates again writes nothing', W.writes.length === 1);
  W.els.ctmRoofCheck.value = '2026-12-31';
  await W.window.saveClaimTiming();
  ok('a future date shows an error toast and writes nothing', W.writes.length === 1 && W.toasts.some((t) => t[0] === 'error'));

  console.log('\n8. lazy load from the Claim Details card');
  const L = makeWorld({ loader: true, coreOnly: true, today: '2026-12-17' });
  ok('claim-timing.js is not loaded at boot', !L.window.ClaimTiming && L.loads.length === 0);
  L.els.insurancePanel = L.el('insurancePanel');
  L.window.ClaimPanel.render('insurancePanel', { claimTiming: { roofCheckDate: '2026-12-16' } });
  for (let i = 0; i < 5; i++) await tick();
  ok('the first card paint loads claim-timing.js through ScriptLoader', L.loads.filter((s) => /^\/pro\/js\/claim-timing\.js\?v=1$/.test(s)).length === 1);
  ok('the claim-timing stylesheet loads with it, through ScriptLoader too', L.loads.some((s) => /^\/pro\/css\/claim-timing\.css\?v=1$/.test(s)));
  ok('then the strip is painted under the card', /data-claim-timing/.test(L.els.insurancePanel.innerHTML) && /Insurance Claim Details/.test(L.els.insurancePanel.innerHTML));
  L.window.ClaimPanel.render('insurancePanel', { claimTiming: { roofCheckDate: '2026-12-16' } });
  L.window.ClaimPanel.render('insurancePanel', { claimTiming: { roofCheckDate: '2026-12-16' } });
  for (let i = 0; i < 5; i++) await tick();
  ok('repainting twice shows one strip, and the file is not fetched again',
    (L.els.insurancePanel.innerHTML.match(/data-claim-timing/g) || []).length === 1 && L.loads.filter((s) => /claim-timing\.js/.test(s)).length === 1);
  L.els.mJdInsurancePanel = L.el('mJdInsurancePanel');
  L.window.ClaimPanel.render('mJdInsurancePanel', { claimTiming: { roofCheckDate: '2026-12-16' } });
  for (let i = 0; i < 5; i++) await tick();
  ok('the dashboard phone copy gets the strip read-only', /data-claim-timing/.test(L.els.mJdInsurancePanel.innerHTML) && !/openClaimTimingEditor/.test(L.els.mJdInsurancePanel.innerHTML));

  console.log('\n9. wiring and scope');
  const pageScripts = (file) => parseTags(fs.readFileSync(path.join(ROOT, 'docs', 'pro', file), 'utf8')).$$('script').map((t) => t.attr('src') || '');
  const pageLinks = (file) => parseTags(fs.readFileSync(path.join(ROOT, 'docs', 'pro', file), 'utf8')).$$('link').map((t) => t.attr('href') || '');
  ok('no page loads claim-timing.js or its CSS at boot',
    ['customer.html', 'dashboard.html'].every((f) => pageScripts(f).concat(pageLinks(f)).every((u) => u.indexOf('claim-timing') === -1)));
  ok('both pages load the bumped claim-core.js',
    ['customer.html', 'dashboard.html'].every((f) => pageScripts(f).indexOf('js/claim-core.js?v=10') !== -1));
  ok('the stylesheet file exists', fs.existsSync(CSS_PATH));
  const ctmCss = require('./lib/src-kit').cssRules(fs.readFileSync(CSS_PATH, 'utf8'));
  const attn = cssRule(ctmCss, '.ctm-attn .ctm-status.ctm-status');
  ok('the attention colour uses the design-system warn token', !!attn && /--ui-warn-text/.test(String(attn.color)));
  const custFacing = ['portal.js', 'document-generator.js', 'document-generator-templates.js'].map((f) => path.join(ROOT, 'docs', 'pro', 'js', f))
    .concat([path.join(ROOT, 'functions', 'render-pdf.js')]).filter((p) => fs.existsSync(p));
  ok('no customer-facing file reads claimTiming', custFacing.every((p) => !/claimTiming/.test(fs.readFileSync(p, 'utf8'))));
  ok('no send, mail or text path in the module', !/sendSms|sendEmail|mailto:|sms:|fileLeadTextDraft|httpsCallable/.test(fs.readFileSync(TIMING_PATH, 'utf8')));
  const world = fs.readFileSync(path.join(ROOT, 'tests', 'lib', 'lead-update-world.js'), 'utf8');
  ok('the Save write shape is registered for the rules budget suite', /claim-timing\.js saveClaimTiming/.test(world));

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('Failed:\n  - ' + fails.join('\n  - ')); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });

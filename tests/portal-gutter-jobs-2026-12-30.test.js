/**
 * tests/portal-gutter-jobs-2026-12-30.test.js — a gutter customer's page, and
 * the visit the rep picks for it (JFK's J-135: A2, A3, A6, A14, A17, A19, A20).
 *
 * On a live gutter job the rep picked "Gutters & Siding Estimate" twice and the
 * page still offered a roof inspection: the choice was never saved. The visit
 * had happened and a proposal was shared, and the page said "Inspection, 0 of 9
 * done".
 *
 * Runs the real getHomeownerPortalView and getPortalStatus over
 * tests/helpers/portal-world.js, and the real booking-events.js in a sandbox.
 * The calendar's height, the photo viewer and the Live label need a browser:
 * tests/portal-page-polish-2026-12-22.test.js.
 *
 * Run: node tests/portal-gutter-jobs-2026-12-30.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const PW = require('./helpers/portal-world');
const { Timestamp, post, counter } = PW;
const PORTAL = require(PW.fnPath('portal.js'));
const PB = require(PW.fnPath('portal-booking.js'));
const { _logic: PS } = require(PW.fnPath('portal-share.js'));
const t = counter(); const ok = t.ok;

const DAY = 86400000, LEAD = 'lead-1', REP = 'rep1', CO = 'co1', TOK = 'REALTOKEN0000000000000AB';
const ts = (d) => Timestamp.fromMillis(Date.now() + d * DAY);
const own = { leadId: LEAD, userId: REP, companyId: CO };
async function view(lead, more) {
  PW.reset(Object.assign({
    [`leads/${LEAD}`]: Object.assign({ userId: REP, companyId: CO, firstName: 'Zed', lastName: 'Test', stage: 'new' }, lead),
    [`users/${REP}`]: { displayName: 'Joe Rep', calcomUsername: 'rep' },
    [`portal_tokens/${TOK}`]: { leadId: LEAD, ownerUid: REP, companyId: CO, expiresAt: ts(20), uses: 0, maxUses: 100 },
  }, more || {}));
  const r = await post(PORTAL.getHomeownerPortalView, { token: TOK });
  if (r.statusCode !== 200) throw new Error('view ' + r.statusCode + ' ' + JSON.stringify(r.body));
  if (PW.W.docs[`leads/${LEAD}`].stage !== ((lead && lead.stage) || 'new')) throw new Error('the stage was changed');
  return r.body;
}
const est = (id, o) => ({ ['estimates/' + id]: Object.assign({ sharedWithHomeowner: true, createdAt: ts(-3), grandTotal: 1000, total: 1000 }, own, o) });
const file = (name, o) => ({ [`leads/${LEAD}/documents/f1`]: Object.assign({ name, type: 'application/pdf', url: 'https://firebasestorage.googleapis.com/v0/b/x/o/docs%2Ff1.pdf?alt=media', sharedWithHomeowner: true, createdAt: ts(-1), userId: REP }, o) });
const appt = (o) => ({ 'appointments/a1': Object.assign({ status: 'booked', title: 'Gutters & Siding Estimate between Joe and Zed', startTime: ts(-1), endTime: ts(-0.98) }, own, o) });
const step = (v, key) => v.progress.milestones.find((m) => m.key === key).state;
const said = (v) => JSON.stringify([v.progress.currentLabel, v.progress.currentBlurb, v.progress.copy.bookLink, v.bookingOffer]);

// The CRM's half, in a sandbox.
const CODE = fs.readFileSync(path.join(PW.ROOT, 'docs/pro/js/booking-events.js'), 'utf8');
function crm(over) {
  const window = Object.assign({ _currentRep: { calcomUsername: 'nobigdeal' }, _brand: () => null, db: {}, doc: (db, ...p) => p.join('/') }, over);
  const ctx = { window, localStorage: { getItem: () => null }, console: { warn() {} }, setTimeout, clearTimeout, Object, String };
  vm.createContext(ctx); vm.runInContext(CODE, ctx);
  return window.NBDBooking;
}
function picker(value) {
  const fns = [];
  return { value, disabled: false, addEventListener: (_, f) => fns.push(f), async pick(k) { this.value = k; for (const f of fns) await f(); } };
}

(async () => {
  console.log('\n1. the visit the rep picks is saved (A14)');
  {
    const B0 = crm();
    ok('the page and the CRM know the same visits', JSON.stringify(B0.KINDS.map((k) => k.kind).sort()) === JSON.stringify(Object.keys(PB.PICKED_TITLE).sort()));
    const writes = [], toasts = [], applied = [];
    let fail = false;
    const B = crm({ updateDoc: async (ref, patch) => { if (fail) throw new Error('offline'); writes.push([ref, patch]); }, showToast: (m, k) => toasts.push([k, m]) });
    const lead = { stage: 'new' }, sel = picker('inspection');
    B.keep(sel, () => lead, 'L9', (k) => applied.push(k));
    await sel.pick('gutters');
    ok('picking one writes it on the customer, with the stage it was picked at', writes.length === 1 && writes[0][0] === 'leads/L9' && JSON.stringify(writes[0][1]) === '{"bookingKind":"gutters","bookingKindStage":"new"}', writes);
    ok('and says so', toasts.length === 1 && toasts[0][0] === 'success' && /^Saved\./.test(toasts[0][1]), toasts);
    ok('a reload reads it back', B.picked(JSON.parse(JSON.stringify(lead))) === 'gutters');
    fail = true;
    await sel.pick('interior');
    ok('a save that fails goes back to the saved visit', sel.value === 'gutters' && applied[applied.length - 1] === 'gutters' && lead.bookingKind === 'gutters');
    ok('…with a clear error, and the picker works again', toasts[1][0] === 'error' && /didn’t save/.test(toasts[1][1]) && sel.disabled === false, toasts);
    const V = crm({ NBDRole: { guard: () => false }, updateDoc: async () => { throw new Error('should not run'); } });
    const vs = picker('inspection'); V.keep(vs, () => ({}), 'L9', () => {}); await vs.pick('gutters');
    ok('a viewer changes nothing', vs.value === 'inspection');
    ok('nothing picked, or a made-up one: no pick', B0.picked({}) === '' && B0.picked({ bookingKind: 'toString' }) === '' && PB.pickedKind({ bookingKind: 'toString' }, true) === '' && PB.pickedKind({ bookingKind: { a: 1 } }, true) === '');
    ok('it holds through the stages before the estimate', B0.picked({ bookingKind: 'gutters', bookingKindStage: 'new', stage: 'contacted' }) === 'gutters');
    ok('a visit picked before the estimate is over once the estimate is out', B0.picked({ bookingKind: 'gutters', bookingKindStage: 'new', stage: 'estimate_submitted' }) === '');
    ok('…and one picked at that stage counts', B0.picked({ bookingKind: 'gutters', bookingKindStage: 'estimate_submitted', stage: 'estimate_submitted' }) === 'gutters');
  }

  console.log('\n2. the customer’s page follows it (A14, A3)');
  let v = await view({ bookingKind: 'gutters', bookingKindStage: 'new' });
  ok('the booking is the gutter visit', v.bookingOffer.mode === 'visit' && v.bookingOffer.kind === 'gutters', said(v));
  ok('and nothing on the page says roof', !/roof/i.test(said(v)), said(v));
  ok('CONTROL: nothing known about the job: the roof check, as before', (v = await view({})).bookingOffer.kind === 'inspection' && /roof/i.test(said(v)), said(v));
  v = await view({ trades: ['gutters'] });
  ok('a job recorded as gutters needs no pick', v.bookingOffer.kind === 'gutters' && !/roof/i.test(said(v)), said(v));
  v = await view({ trades: ['gutters'], bookingKind: 'question', bookingKindStage: 'new' });
  ok('a call picked instead of a visit: the words say a call', v.bookingOffer.kind === 'question' && v.bookingOffer.title === 'Pick a time for a call' && v.progress.copy.bookLink === v.bookingOffer.title, said(v));
  v = await view({ stage: 'estimate_submitted', bookingKind: 'gutters', bookingKindStage: 'new' }, est('e1'));
  ok('the estimate is out: an earlier pick does not bring the visit back', v.bookingOffer.mode === 'estimate' && v.bookingOffer.kind === 'estimate', said(v));
  v = await view({ stage: 'estimate_submitted', bookingKind: 'gutters', bookingKindStage: 'estimate_submitted' }, est('e1'));
  ok('…one made at that stage does', v.bookingOffer.mode === 'visit' && v.bookingOffer.kind === 'gutters', said(v));
  v = await view({ stage: 'contract_signed', bookingKind: 'gutters', bookingKindStage: 'contract_signed' }, est('e1', { signatureStatus: 'signed', signedAt: ts(-1), signedPrice: { totalCents: 100000 } }));
  ok('signed: a call, never a visit, whatever was picked', v.bookingOffer.mode === 'talk' && v.bookingOffer.kind === 'question', said(v));
  v = await view({ stage: 'closed', bookingKind: 'gutters', bookingKindStage: 'closed' });
  ok('finished: nothing to book', v.bookingOffer === null);

  console.log('\n3. an adjuster meeting is for an insurance job (A20)');
  ok('a gutter job’s page is not told to offer one', !(await view({ trades: ['gutters'] })).bookingOffer.insurance);
  ok('an insurance job’s is', (await view({ jobType: 'insurance' })).bookingOffer.insurance === true);
  {
    const PJS = fs.readFileSync(path.join(PW.ROOT, 'docs/pro/js/portal.js'), 'utf8').replace(/\r\n/g, '\n');
    const i = PJS.indexOf('  function _uploadCardWords('), ctx = {}; vm.createContext(ctx);
    vm.runInContext(PJS.slice(i, PJS.indexOf('\n  }\n', i) + 4) + '\nthis.up=_uploadCardWords;', ctx);
    ok('the upload card asks a neutral question from the first day (A19)', !/storm|damage|mid-job/i.test(JSON.stringify(ctx.up({ currentKey: 'inspection' }))));
  }

  for (const [stage, docs] of [['new', {}], ['estimate_submitted', est('e1')]]) {
    const own1 = { trades: ['gutters'], stage, bookingKind: 'adjuster', bookingKindStage: stage };
    v = await view(own1, docs);
    ok(stage + ': an adjuster meeting picked on a job that isn’t insurance is not the page’s calendar', v.bookingOffer.kind !== 'adjuster' && !/meet at your home/.test(said(v)), said(v));
    ok('…and on an insurance job it is', (await view(Object.assign({}, own1, { jobType: 'insurance' }), docs)).bookingOffer.kind === 'adjuster');
  }

  {
    // The text and copy buttons on the customer page read the same pick (Lincoln, 2026-12-30). The real claim rule, as customer.html loads it.
    const window = { NBDJurisdiction: require(path.join(PW.ROOT, 'docs/pro/js/ky-insurance-law.js')) };
    const said2 = [], wrote = [];
    const B = crm(Object.assign(window, { updateDoc: async (ref, p) => { wrote.push(p); }, showToast: (m) => said2.push(m) }));
    const cash = { jobType: 'cash', trades: ['gutters'], stage: 'new', bookingKind: 'adjuster', bookingKindStage: 'new' };
    ok('the CRM’s text drops an adjuster meeting saved on a cash job', B.picked(cash) === '' && B.suggest(cash) === 'gutters', [B.picked(cash), B.suggest(cash)]);
    ok('…and keeps it on an insurance job', B.picked(Object.assign({}, cash, { jobType: 'insurance' })) === 'adjuster');
    ok('…or a cash job with a claim on file, as the page does', B.picked(Object.assign({}, cash, { claimNumber: 'ZZ-1' })) === 'adjuster');
    ok('a job with a roof in it still gets the roof visit', B.suggest({ stage: 'new', trades: ['gutters', 'roofing'] }) === 'inspection' && B.suggest({ stage: 'new', trades: ['interior'] }) === 'interior');
    ok('a cash job marked "No Claim" is not steered to one either', B.suggest({ jobType: 'cash', trades: ['gutters'], stage: 'new', claimStatus: 'No Claim' }) === 'gutters');
    const sel = picker('gutters'), used = [];
    B.keep(sel, () => cash, 'L9', (k) => used.push(k));
    await sel.pick('adjuster');
    ok('picking one on a cash job: nothing saved, the buttons and the picker stay as they were, and it says why', !wrote.length && !used.includes('adjuster') && sel.value === 'gutters' && /only on an insurance job/.test(said2.join()), { wrote, used, said2 });
    cash.jobType = 'insurance';
    await sel.pick('adjuster');
    ok('marked insurance on the same page: it saves', wrote.length === 1 && used.join() === 'adjuster' && sel.value === 'adjuster', { wrote, used });
  }

  console.log('\n4. progress follows a shared quote (A6)');
  v = await view({ trades: ['gutters'] }, Object.assign(est('e1'), appt()));
  ok('visit been and gone, estimate shared, stage never moved: at Estimate', v.progress.currentKey === 'estimate' && /written quote/.test(v.progress.currentBlurb), said(v));
  ok('both are ticked, and nothing is signed', step(v, 'inspection') === 'done' && v.progress.doneCount === 2 && step(v, 'signed') === 'upcoming', v.progress);
  ok('it asks about the estimate, not for a first visit', v.bookingOffer.mode === 'estimate', said(v));
  ok('no warranty is promised on gutter work with none on file', step(v, 'warranty') === 'skipped');
  ok('…and it is listed once there is one', step(await view({ trades: ['gutters'], warranty: { tier: 'x' } }, est('e1')), 'warranty') === 'upcoming');
  ok('CONTROL: a whole roof still lists it', step(await view({ trades: ['roofing'] }, est('e1')), 'warranty') === 'upcoming');
  v = await view({ trades: ['gutters'] }, est('e1'));
  ok('no visit on record: the estimate counts, the visit is left out, not claimed', v.progress.currentKey === 'estimate' && step(v, 'inspection') === 'skipped' && v.progress.doneCount === 1);
  const billed = { 'invoices/i1': Object.assign({ status: 'sent', total: 1000, balanceDue: 1000, amountPaid: 0, createdAt: ts(-1) }, own) };
  v = await view({ trades: ['gutters'], stage: 'final_payment' }, billed);
  ok('at the final payment with no warranty on file, “Next up” never names the step that is left out', step(v, 'warranty') === 'skipped' && !!v.progress.nextLabel && v.progress.nextLabel !== 'Warranty', [v.progress.currentKey, v.progress.nextLabel]);
  v = await view({ trades: ['gutters'], stage: 'final_payment', warranty: { tier: 'x' } }, billed);
  ok('CONTROL: with one on file it is next', v.progress.nextLabel === 'Warranty', v.progress.nextLabel);
  for (const [name, o] of [['cancelled', { status: 'cancelled' }], ['a no-show', { outcome: 'no_show' }], ['a phone call', { title: 'Estimate Walkthrough' }], ['still to come', { startTime: ts(2), endTime: ts(2.1) }], ['another company’s', { userId: 'x', companyId: 'other' }]]) {
    ok('an appointment that was ' + name + ' is not a visit', step(await view({}, Object.assign(est('e1'), appt(o))), 'inspection') === 'skipped');
  }
  v = await view({ trades: ['gutters'] }, file('NBD_Gutter_Proposal_Two_Options.pdf'));
  ok('a proposal shared as a PDF counts', v.progress.currentKey === 'estimate' && v.bookingOffer && v.bookingOffer.mode === 'estimate', said(v));
  for (const [name, lead, docs] of [
    ['another PDF', {}, file('Color chart.pdf')], ['one not shared', {}, file('Proposal.pdf', { sharedWithHomeowner: false })],
    ['a carrier’s estimate on an insurance job', { jobType: 'insurance' }, file('Estimate.pdf')], ['a supplier’s', {}, file('supplier estimate.pdf')], ['an unshared estimate', {}, est('e1', { sharedWithHomeowner: false })]]) {
    ok(name + ' does not', (await view(lead, docs)).progress.currentKey === 'inspection');
  }
  v = await view({ activeJobId: 'j2' }, Object.assign({ [`leads/${LEAD}/jobs/j2`]: { title: 'Gutters', stage: 'new', createdAt: ts(-2) } }, est('e1', { createdAt: ts(-400) })));
  ok('a customer back for a new job: last year’s quote says nothing about it', v.progress.currentKey === 'inspection', said(v));
  ok('the stage a rep did move is left alone', (await view({ stage: 'crew_scheduled' }, est('e1'))).progress.currentKey === 'scheduled');

  console.log('\n5. which estimate the page shows (A2)');
  const two = (o) => Object.assign(est('old', { grandTotal: 1900, total: 1900, createdAt: ts(-1) }), est('new', Object.assign({ grandTotal: 5200, total: 5200, createdAt: ts(-2) }, o)));
  ok('the primary one, once it is shared', (await view({ primaryEstimateId: 'new' }, two())).estimate.grandTotal === 5200);
  ok('not shared: the page keeps the one that is', (await view({ primaryEstimateId: 'new' }, two({ sharedWithHomeowner: false }))).estimate.grandTotal === 1900);
  ok('a signed one still comes first', (await view({ primaryEstimateId: 'new' }, Object.assign(two(), est('old', { grandTotal: 1900, total: 1900, signatureStatus: 'signed', signedAt: ts(-1), signedPrice: { totalCents: 190000 } })))).estimate.id === 'old');
  {
    const d = (o) => ({ lead: { primaryEstimateId: 'new' }, deals: [], envelopes: [], documents: [], links: [], jobStartMs: 0, estimates: Object.entries(two(o)).map(([k, e]) => Object.assign({ id: k.slice(10) }, e)) });
    const w = (o) => { const x = d(o); return PS.otherEstimateShown(x, PS.estimateStates(x)); };
    const m = w({ sharedWithHomeowner: false });
    ok('the CRM says which one the customer sees, and which one waits', m && /\$1,900 estimate/.test(m.text) && /\$5,200 estimate isn’t shared/.test(m.text), m);
    ok('nothing to say once the primary one is shared', w() === null);
  }

  console.log('\n6. the lengths the CRM shows are the calendar’s (A17)');
  {
    const min = Object.fromEntries(crm().KINDS.map((k) => [k.slug, parseInt(k.meta, 10)]));
    // Read on the public booking page, 2026-12-30.
    ok('all seven match', JSON.stringify(min) === JSON.stringify({ 'roof-inspection': 60, 'roof-question-call': 15, 'adjuster-meeting': 90, 'estimate-walkthrough': 30, 'gutter-siding-estimate': 30, 'interior-repair-estimate': 30, 'roof-inspection-lexington': 60 }), min);
  }
  t.done();
})().catch((e) => { console.error(e); process.exit(1); });

/**
 * tests/portal-finished-job-2026-12-30.test.js — the page follows what the
 * records say, not a stage nobody moved (JFK's portal lists: J-128 C1 to C5 and
 * J-127 item 1).
 *
 * The first real portal link goes to a finished, invoiced job that still sat at
 * an estimate stage: the page said "You have a written quote", offered to book
 * an inspection, asked about storm damage and printed "Scheduled for" a past
 * day. A job on next week's calendar was told to pick an inspection time.
 *
 * Runs the real getHomeownerPortalView over tests/helpers/portal-world.js, then
 * draws the answer with the page's own functions.
 *
 * Run: node tests/portal-finished-job-2026-12-30.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const PW = require('./helpers/portal-world');
const { Timestamp, post, W, counter } = PW;
const PORTAL = require(PW.fnPath('portal.js'));
const JW = require(PW.fnPath('job-words.js'));
const DP = require(PW.fnPath('portal-doc-policy.js'));
const { nyDate } = require(PW.fnPath('production-flow-logic.js'));
const t = counter(); const ok = t.ok;
const PJS = fs.readFileSync(path.join(PW.ROOT, 'docs/pro/js/portal.js'), 'utf8').replace(/\r\n/g, '\n');

const DAY = 86400000, LEAD = 'lead-1', REP = 'rep1', CO = 'co1', TOK = 'REALTOKEN0000000000000AB';
const ts = (d) => Timestamp.fromMillis(Date.now() + d);
const ymd = (d) => nyDate(Date.now() + d * DAY);
const own = { leadId: LEAD, userId: REP, companyId: CO };
async function view(lead, more) {
  PW.reset(Object.assign({
    [`leads/${LEAD}`]: Object.assign({ userId: REP, companyId: CO, firstName: 'Zed', lastName: 'Test', stage: 'contacted' }, lead),
    [`users/${REP}`]: { displayName: 'Joe Rep', calcomUsername: 'rep' },
    [`portal_tokens/${TOK}`]: { leadId: LEAD, ownerUid: REP, companyId: CO, expiresAt: ts(20 * DAY), uses: 0, maxUses: 100 },
  }, more || {}));
  const before = JSON.stringify(W.docs[`leads/${LEAD}`].stage);
  const r = await post(PORTAL.getHomeownerPortalView, { token: TOK });
  if (r.statusCode !== 200) throw new Error('view ' + r.statusCode + ' ' + JSON.stringify(r.body));
  if (JSON.stringify(W.docs[`leads/${LEAD}`].stage) !== before) throw new Error('the stage was changed');
  return r.body;
}
const est = (o) => ({ 'estimates/e1': Object.assign({ sharedWithHomeowner: true, createdAt: ts(-30 * DAY), grandTotal: 1000, total: 1000 }, own, o) });
const invoice = (o) => ({ 'invoices/i1': Object.assign({ status: 'sent', total: 1000, balanceDue: 1000, amountPaid: 0, createdAt: ts(-DAY) }, own, o) });
const envelope = (o) => ({ 'esign_envelopes/env1': Object.assign({ ownerUid: REP, companyId: CO, leadId: LEAD, status: 'completed', signedPath: `esign/${REP}/${LEAD}/env1/signed.pdf`, signedAt: ts(-9 * DAY), title: 'Roofing Contract' }, o) });
const says = (v) => JSON.stringify([v.progress.currentLabel, v.progress.currentBlurb, v.progress.milestones.map((m) => [m.label, m.state]), v.today, v.estimate && v.estimate.jobStatus]);

// The page's own small functions, lifted.
function lift(name) {
  const i = PJS.indexOf('  function ' + name + '(');
  if (i < 0) throw new Error('no ' + name);
  return PJS.slice(i, PJS.indexOf('\n  }\n', i) + 4);
}
const ctx = {}; vm.createContext(ctx);
vm.runInContext(['_uploadCardWords', '_bookingOffer', '_scheduleLine'].map(lift).join('\n') + '\nthis.up=_uploadCardWords;this.offer=_bookingOffer;this.line=_scheduleLine;', ctx);

(async () => {
  console.log('\n1. finished and invoiced, card left at an estimate stage (C1, C2, C3, C4)');
  let v = await view({ stage: 'estimate_sent_cash', scheduledDate: ymd(-8), installCompletedAt: ts(-7 * DAY) }, Object.assign(est(), invoice(), envelope({ title: 'smith_roof_agreement_v3 FINAL.pdf' })));
  ok('it does not say "You have a written quote"', !/written quote/i.test(says(v)), says(v));
  ok('it is at the payment step, and says the invoice is ready', v.progress.currentKey === 'payment' && /invoice/i.test(v.progress.currentBlurb), v.progress.currentBlurb);
  ok('nothing to book: no offer and no link', v.bookingOffer === null && v.bookingUrl === null);
  ok('the past day is not printed as a plan', v.progress.datePassed === true);
  ok('it never claims the job is paid, and no rating opens', v.progress.paidInFull === false && v.rating.canRate === false);
  ok('the signed agreement has a readable name', v.documents.some((d) => d.name === 'Signed agreement') && !/smith_roof/i.test(JSON.stringify(v.documents)), v.documents);
  ok('the upload card asks a neutral question', ctx.up(v.progress).title === 'Send us a photo' && !/storm|mid-job|damage/i.test(JSON.stringify(ctx.up(v.progress))));

  console.log('\n2. what each record proves, and no more');
  v = await view({ stage: 'estimate_submitted' }, Object.assign(est(), envelope()));
  ok('a signed contract, no date: signed, and only that', v.progress.currentKey === 'signed' && /signed/i.test(v.progress.currentBlurb) && !/schedule/i.test(v.progress.currentBlurb), v.progress.currentBlurb);
  ok('a signed job is offered a call, never a visit', v.bookingOffer && v.bookingOffer.mode === 'talk' && v.bookingOffer.kind === 'question');
  v = await view({ stage: 'estimate_submitted' }, Object.assign(est(), { [`leads/${LEAD}/documents/d1`]: { type: 'contract', status: 'signed', userId: REP } }));
  ok('a contract signed in person counts too', v.progress.currentKey === 'signed');
  for (const title of ['Change order 2', 'Certificate of Completion', 'Warranty registration agreement']) {
    v = await view({ stage: 'estimate_submitted' }, Object.assign(est(), envelope({ title })));
    ok(`a signed "${title}" is not a signed contract`, v.progress.currentKey === 'estimate');
  }
  // Lincoln's check, Dec 30: a contract signed as an uploaded file, whose name is all underscores, and nothing else on file.
  for (const title of ['Zed_Test_Roofing_Agreement', 'zed-roof-contract_v2.pdf']) {
    v = await view({ stage: 'estimate_submitted' }, Object.assign(est(), envelope({ title })));
    ok(`"${title}" is a signed contract`, v.progress.currentKey === 'signed' && v.documents.some((d) => d.name === 'Signed agreement'), v.progress.currentKey);
  }
  for (const title of ['zed_change_order_agreement.pdf', 'zed_warranty_agreement.pdf', 'lien_waiver_contract_work.pdf', 'completion_agreement.pdf']) {
    v = await view({ stage: 'estimate_submitted' }, Object.assign(est(), envelope({ title })));
    ok(`"${title}" is not`, v.progress.currentKey === 'estimate', v.progress.currentKey);
  }
  // Signed and billed (a deposit) with the card not moved: no finished work, no warranty next.
  v = await view({ stage: 'estimate_submitted' }, Object.assign(est({ signatureStatus: 'signed' }), invoice()));
  ok('billed early: the estimate reads Signed, never Work complete', v.estimate.jobStatus.key === 'signed' && !/complete/i.test(JSON.stringify(v.estimate.jobStatus)), v.estimate.jobStatus);
  ok('... and nothing is named as next', !v.progress.nextLabel && v.progress.pending === true, v.progress.nextLabel);
  v = await view({ stage: 'estimate_submitted', scheduledWeek: '2099-01-05' }, Object.assign(est({ signatureStatus: 'signed' }), invoice()));
  ok('... its planned week still shows', v.progress.datePassed === false, v.progress);
  v = await view({ stage: 'estimate_submitted', scheduledDate: ymd(-3) }, Object.assign(est({ signatureStatus: 'signed' }), invoice()));
  ok('... and a day that has passed does not', v.progress.datePassed === true && v.estimate.jobStatus.key === 'signed', v.progress);
  v = await view({ stage: 'estimate_submitted' }, est());
  ok('CONTROL: a plain quote still says so, and offers to talk it through', v.progress.currentKey === 'estimate' && /written quote/i.test(v.progress.currentBlurb) && v.bookingOffer.mode === 'estimate');
  v = await view({ stage: 'estimate_submitted' }, Object.assign(est(), invoice({ status: 'paid', balanceDue: 0, amountPaid: 1000 })));
  ok('a returning customer\'s old paid invoice does not move the new quote', v.progress.currentKey === 'estimate', v.progress.currentKey);
  v = await view({ stage: 'estimate_submitted', activeJobId: 'j2', primaryEstimateId: 'e1' }, Object.assign(est(), envelope()));
  ok('on a second job, the first job\'s contract is not this one\'s', v.progress.currentKey === 'estimate');
  v = await view({ stage: 'estimate_submitted', activeJobId: 'j2', primaryEstimateId: 'e1' }, Object.assign(est(), envelope({ estimateId: 'e1', kind: 'estimate' })));
  ok('CONTROL: the second job\'s own signed estimate is', v.progress.currentKey === 'signed');
  v = await view({ stage: 'closed', scheduledDate: ymd(-30) }, Object.assign(est({ signatureStatus: 'signed' }), invoice({ status: 'paid', balanceDue: 0, amountPaid: 1000 })));
  ok('CONTROL: a closed, paid job is paid in full as before', v.progress.paidInFull === true && v.progress.currentKey === 'review' && v.bookingOffer === null);

  console.log('\n3. on next week\'s calendar, stage still Contacted (item 1)');
  v = await view({ stage: 'contacted', scheduledDate: ymd(3) });
  ok('it shows the scheduled work', v.progress.currentKey === 'scheduled' && v.today && v.today.when === 'soon' && !v.progress.datePassed);
  ok('it does not ask for an inspection anywhere', v.bookingOffer === null && v.bookingUrl === null && !/inspection|pick your/i.test(says(v).replace(/"inspection"/g, '')), says(v));
  ok('no time on file: the date alone, no made-up arrival', v.progress.scheduleWindow === null && ctx.line(ymd(3), ymd(0)).text.indexOf('Crew arrives ') === 0);
  ok('nothing is marked signed that was not', v.progress.milestones.find((m) => m.key === 'signed').state !== 'done');
  v = await view({ stage: 'contacted', scheduledDate: ymd(3) }, est());
  ok('an unsigned estimate on it still reads as sent, not signed', !v.estimate.jobStatus && v.estimate.signedVia == null && v.estimate.grandTotal === 1000, v.estimate);
  v = await view({ stage: 'contract_signed', scheduledDate: ymd(-4) });
  ok('the day passed and nobody updated it: no date, no "getting you on the schedule"', v.progress.datePassed === true && !/schedule/i.test(v.progress.currentBlurb), v.progress.currentBlurb);
  v = await view({ stage: 'contacted' });
  ok('CONTROL: a new lead is still asked to pick a time', v.bookingOffer.mode === 'visit' && !!v.bookingUrl && v.progress.pending);

  console.log('\n4. the words fit the work');
  v = await view({ stage: 'contacted' });
  ok('roof work: Roof Check, your roof', v.progress.milestones[0].label === 'Roof Check' && /look at your roof/.test(v.progress.currentBlurb) && v.progress.copy.bookLink === 'Pick your roof check time' && v.bookingOffer.kind === 'inspection');
  v = await view({ stage: 'contacted', trades: ['gutters'] });
  ok('gutters: a gutter visit, booked as one, with no roof in it', v.progress.milestones[0].label === 'Gutter visit' && /your gutters/.test(v.progress.currentBlurb) && v.bookingOffer.kind === 'gutters' && !/roof/i.test(says(v) + v.progress.copy.bookLink), says(v));
  v = await view({ stage: 'crew_scheduled', trades: ['gutters'], scheduledDate: ymd(2) }, est({ signatureStatus: 'signed', rows: [{ name: 'Downspout', total: 100 }] }));
  ok('a gutter job has a work day, not a build day', /work day/i.test(says(v)) && !/build day/i.test(says(v)), says(v));
  v = await view({ stage: 'contacted', serviceType: 'Downspout repair' });
  ok('a downspout repair is gutter work', v.progress.milestones[0].label === 'Gutter visit');
  ok('a roof with a gutter apron line is still a roof', JW.workFor({}, { rows: [{ name: 'Shingles', total: 9000 }, { name: 'Gutter apron', total: 180 }] }).kind === 'roof');

  console.log('\n5. names of signed documents');
  [['Roofing Contract — 12 Main St', 'Roofing Contract — 12 Main St'], ['CO_2_change-order.pdf', 'Signed change order'], ['scan0001.pdf', 'Signed document'], ['', 'Signed document'], ['Proposal-2026-10-04', 'Signed agreement'], ['Repair agreement', 'Repair agreement'],
    ['workmanship_warranty_certificate.pdf', 'Signed warranty'], ['Warranty claim form.pdf', 'Signed document'], ['roof_warranty_agreement.pdf', 'Signed document'], ['lien_waiver.pdf', 'Signed waiver'], ['Lien notice.pdf', 'Signed document']]
    .forEach(([a, b]) => ok(`"${a}" reads "${b}"`, DP.signedTitle({ title: a }) === b, DP.signedTitle({ title: a })));

  console.log('\n6. an answer from a server older than the page');
  ok('no bookingOffer in the answer: the old rule, minus an inspection after signing', ctx.offer({}, false, false).mode === 'visit' && ctx.offer({}, true, false).mode === 'estimate' && ctx.offer({}, false, true).kind === 'question');
  ok('null means no card', ctx.offer({ bookingOffer: null }, true, true) === null);
  t.done();
})().catch((e) => { console.error(e); process.exit(1); });

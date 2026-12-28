/**
 * tests/shingle-color-check-2026-12-28.test.js: the shingle wrapper photo beside the ordered color
 * (docs/pro/js/shingle-color-check.js, flag shingleColorCheck). The rules only; the screen has its own
 * suite, shingle-color-check-ui-2026-12-28.test.js. Every job is made up.
 *
 * Run: node tests/shingle-color-check-2026-12-28.test.js
 */
'use strict';
const C = require('../docs/pro/js/shingle-color-check.js');
const PL = require('../docs/pro/js/production-logic.js');
const RS = require('./lib/src-kit').loadInVm('docs/pro/js/roof-systems.js', {}).NBDRoofSystems;
const CAT = require('./lib/estimate-world')(true).NBD_XACT_CATALOG;
const { ok, section, done } = require('./lib/src-kit').suite('Shingle color check, the rules');

const TODAY = '2027-03-10';
const sheet = { estimateId: 'e1', jobId: 'j1', shingle: 'GAF Timberline HDZ', color: 'Charcoal', text: 'Shingle: GAF Timberline HDZ\nColor: Charcoal' };
const job = (x) => Object.assign({ id: 'a', activeJobId: 'j1', stage: 'materials_delivered', address: '1 Sample St', crewSheet: sheet, scheduledDate: '2027-03-20' }, x);
const checked = (x) => Object.assign({ jobId: 'j1', photoId: 'p1', shingle: 'GAF Timberline HDZ', color: 'Charcoal', result: 'right', at: '2027-03-09T12:00:00Z' }, x);
const st = (l, orders, ests) => C.status(l, orders, ests, TODAY);

section('What was ordered');
ok('the crew sheet for this job comes first', JSON.stringify(C.ordered(job({ jobColorChoice: 'Charcoal' }))) === JSON.stringify({ shingle: 'GAF Timberline HDZ', color: 'Charcoal', other: '' }));
ok('a crew sheet from another job is not read', C.ordered(job({ activeJobId: 'j2', jobColorChoice: 'Slate' })).color === 'Slate' && C.ordered(job({ activeJobId: 'j2' })).shingle === '');
ok('with no crew sheet, the material order names the shingle', C.ordered(job({ crewSheet: null }), [{ status: 'cancelled', items: [{ code: 'RFG 240-GAF-NS', name: 'Old one' }] }, { status: 'ordered', items: [{ code: 'RFG SYN-GAF', name: 'Underlayment' }, { code: 'RFG 240-TAMKO-TITAN', name: 'TAMKO Titan XT' }] }]).shingle === 'TAMKO Titan XT');
ok('and with no order, the estimate the job runs on does', C.ordered(job({ crewSheet: null, primaryEstimateId: 'e2' }), [], [{ id: 'e1', rows: [{ code: 'RFG 240-GAF-NS', desc: 'Wrong' }] }, { id: 'e2', rows: [{ code: 'RFG 240-GAF-UHDZ', desc: 'Timberline UHDZ' }] }]).shingle === 'Timberline UHDZ');
ok('two colors on file that disagree are both shown', C.ordered(job({ jobColorChoice: 'Weathered Wood' })).other === 'Weathered Wood');
ok('the same color written two ways is one color', C.ordered(job({ jobColorChoice: 'Timberline HDZ - charcoal' })).other === '' && C.same('Charcoal', 'CHARCOAL ') && !C.same('Slate', 'Slateline') && !C.same('', ''));
const shingleCodes = (CAT.items || CAT.all()).map((x) => x.code);
ok('a shingle is the same thing here as in the roof lineup (' + shingleCodes.length + ' catalog codes)', shingleCodes.length > 200 && shingleCodes.every((c) => C.isShingle(c) === RS.isShingleCode(c)));

section('Which jobs are asked');
ok('a gutter or siding job is not', st(job({ crewSheet: null, subType: 'gutters', jobColorChoice: 'White' })).state === 'hide');
ok('new siding is a full replacement and still is not', st(job({ crewSheet: null, workType: 'full_replacement', trades: ['siding'], jobColorChoice: 'Gray' })).state === 'hide' && st(job({ crewSheet: null, workType: 'full_replacement', trades: ['siding', 'roofing'] })).state === 'nocolor');
ok('a new roof is, before its crew sheet is made', st(job({ crewSheet: null, subType: 'full_replacement' })).state === 'nocolor');
ok('a lead that has not signed is not', st(job({ stage: 'estimate_sent' })).state === 'hide');
ok('a finished job with no photo is left alone', st(job({ stage: 'install_complete' })).state === 'hide' && st(job({ stage: 'closed' })).state === 'hide');
ok('a finished job that was checked still shows it', st(job({ stage: 'closed', shingleCheck: checked() })).state === 'right');
ok('a deleted or lost job is not', st(job({ deleted: true })).state === 'hide' && st(job({ _stageRole: 'lost' })).state === 'hide');

section('Where it stands');
ok('no photo yet', st(job()).state === 'photo' && !st(job()).urgent);
ok('a photo with no answer yet', st(job({ shingleCheck: checked({ result: '' }) })).state === 'answer');
ok('right', st(job({ shingleCheck: checked() })).state === 'right' && C.headline(st(job({ shingleCheck: checked() }))) === '');
ok('wrong says to keep the old roof on', st(job({ shingleCheck: checked({ result: 'wrong' }) })).state === 'wrong' && /Keep the old roof on/.test(C.headline(st(job({ shingleCheck: checked({ result: 'wrong' }) })))));
ok('a color changed after the answer asks again', st(job({ shingleCheck: checked({ color: 'Slate' }) })).state === 'changed');
ok('so does a different shingle in the same color', st(job({ shingleCheck: checked({ shingle: 'GAF Timberline NS' }) })).state === 'changed' && /GAF Timberline NS, Charcoal.*GAF Timberline HDZ, Charcoal/.test(C.headline(st(job({ shingleCheck: checked({ shingle: 'GAF Timberline NS' }) })))));
ok('a second job on the same customer starts fresh', st(job({ activeJobId: 'j2', subType: 'full_replacement', jobColorChoice: 'Slate', shingleCheck: checked() })).state === 'photo');
for (const [why, over, words] of [['tomorrow', { scheduledDate: '2027-03-11' }, 'The crew starts tomorrow'], ['today', { scheduledDate: TODAY }, 'The crew starts today'], ['a start day that has passed', { scheduledDate: '2027-03-08' }, 'The start day has passed'], ['work under way', { stage: 'install_in_progress', scheduledDate: '' }, 'The crew has started']]) {
  const s = st(job(over));
  ok('urgent with no photo: ' + why, s.urgent && C.headline(s).indexOf(words + '. ') === 0, C.headline(s));
  ok('and quiet once the color is right: ' + why, !st(job(Object.assign({ shingleCheck: checked() }, over))).urgent);
}
ok('two days out is not urgent', !st(job({ scheduledDate: '2027-03-12' })).urgent);

section('Tomorrow\'s installs');
ok('says what is missing, or that it is checked', C.tomorrowLine(st(job())).text === 'No photo of the shingle wrapper yet.' && C.tomorrowLine(st(job({ shingleCheck: checked() }))).ok);
ok('says nothing on a job with no shingles', C.tomorrowLine(st(job({ crewSheet: null, subType: 'gutters' }))) === null);
ok('every state has its words', ['nocolor', 'photo', 'answer', 'changed', 'wrong'].every((state) => C.tomorrowLine({ state, record: {} }).text));

section('The job sheet to the crew');
const text = PL.jobSheet({ lead: job(), orders: [], sub: { name: 'Sample Crew' } });
const out = C.withSheetLine(text, C.sheetLine(st(job())));
ok('the line names the shingle and the color', C.sheetLine(st(job())) === 'Before tear-off: check that the shingle wrapper says GAF Timberline HDZ, Charcoal. Text me a photo of the wrapper. If it says anything else, stop and call me first.');
ok('it goes above the scope, once, and nothing else on the sheet moves', out.split('Before tear-off:').length === 2 && out.indexOf('Before tear-off:') < out.indexOf('Scope:') && out.replace('\n' + C.sheetLine(st(job())) + '\n', '') === text);
ok('no color on file: the crew waits for an answer', /so I can check the color\. Wait for my OK first\./.test(C.sheetLine(st(job({ crewSheet: null, subType: 'full_replacement' })))));
ok('gone once the color is checked, and never on a gutter job', C.sheetLine(st(job({ shingleCheck: checked() }))) === '' && C.sheetLine(st(job({ crewSheet: null, subType: 'gutters' }))) === '' && C.withSheetLine(text, '') === text);

section('What is saved');
const rec = C.record(job(), C.ordered(job()), 'p9', 'right', '2027-03-10T10:00:00Z', 'u1');
ok('the photo, the answer, and what was on order at that moment', JSON.stringify(rec) === JSON.stringify({ jobId: 'j1', photoId: 'p9', shingle: 'GAF Timberline HDZ', color: 'Charcoal', result: 'right', at: '2027-03-10T10:00:00Z', by: 'u1' }));
ok('anything but right or wrong is no answer', C.record(job(), C.ordered(job()), 'p9', 'maybe', 'x').result === '');
done();

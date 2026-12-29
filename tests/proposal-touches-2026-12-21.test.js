/**
 * tests/proposal-touches-2026-12-21.test.js
 *
 * Post-proposal touches on days 1, 3, 7 and 14 (J-045, from the J-044 sales
 * process review). They ride the Open Estimates Follow-Up Board
 * (docs/pro/js/estimate-follow-board.js) and the Follow-up board's "quiet"
 * section, dark behind the proposalTouches flag; the wordings are
 * functions/proposal-touch-templates.js on the existing fileLeadTextDraft
 * callable. Pins:
 *   1. with no cadence option the board is exactly today's (3/7/14/30, est_follow_*);
 *   2. with cadence 'touches14': day 1 first, then 3, 7, 14, each after a send;
 *      after the day-14 send the row leaves the board ("finished"), so the
 *      Re-engage queue takes the lead; nothing at day 30;
 *   3. the four server wordings: business name, STOP line, length, the Kentucky
 *      gate, no banned word (positive control), client lines equal server lines;
 *   4. the Follow-up board passes the cadence through to the quiet section;
 *   5. source guards: the callable refuses pt_* unless proposalTouches is on,
 *      the browser picks the cadence from that flag only, nothing sends.
 * Synthetic data only (public repo): ZZ_QA ids.
 * Run: node tests/proposal-touches-2026-12-21.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); failed++; }
}
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"\\])\/\/[^\n]*/g, '$1');

const B = require(path.join(ROOT, 'docs/pro/js/estimate-follow-board.js'));
const FU = require(path.join(ROOT, 'docs/pro/js/follow-up-board-logic.js'));
const T = require(path.join(ROOT, 'functions/proposal-touch-templates.js'));
const PD = require(path.join(ROOT, 'functions/pixel-draft-logic.js'));
const L = require(path.join(ROOT, 'functions/agent-mcp-logic.js'));

const DAY = 86400000;
const NOW = Date.UTC(2026, 11, 21, 15);
const ago = (d) => NOW - d * DAY;
const est = (id, daysOut, over) => Object.assign({
  id, firstName: 'ZZ_QA', lastName: id, stage: 'estimate_sent_cash', lastSharedAt: ago(daysOut), jobValue: 10000,
  phone: '(859) 555-0101', email: 'zz_qa@example.com', tcpaConsent: true,
}, over || {});
const rows = (b) => [].concat.apply([], b.groups.map((g) => g.rows));
const rowOf = (b, id) => rows(b).filter((r) => r.leadId === id)[0];
const TOUCH = { cadence: 'touches14' };

console.log('1. flag off: the board is unchanged');
{
  ok('default cadence is still 3, 7, 14, 30 with N = 3', B.CADENCE.join() === '3,7,14,30' && B.MIN_DAYS === 3);
  ok('a 1-day-old estimate is not on the default board', rows(B.buildBoard([est('a', 1)], NOW)).length === 0);
  ok('a 3-day-old estimate gets est_follow_d3 by default', rowOf(B.buildBoard([est('a', 3)], NOW), 'a').step.key === 'est_follow_d3');
  ok('46 days untouched still gets the closing wording by default', rowOf(B.buildBoard([est('a', 46)], NOW), 'a').step.key === 'est_follow_d30');
  ok('an unknown cadence value is the default, never the touches', rowOf(B.buildBoard([est('a', 3)], NOW, { cadence: 'yes' }), 'a').step.key === 'est_follow_d3');
  ok('default steps carry no mode', !('mode' in rowOf(B.buildBoard([est('a', 3)], NOW), 'a').step));
}

console.log('2. touches14: days 1, 3, 7, 14, then the Re-engage queue');
{
  ok('touch cadence is 1, 3, 7, 14 and matches the server', B.TOUCH_CADENCE.join() === '1,3,7,14' && T.CADENCE_DAYS.join() === '1,3,7,14');
  ok('keys match the server, in order', B.TOUCH_KEYS.join() === T.TEMPLATE_KEYS.join() && T.TEMPLATE_KEYS.join() === 'pt_d1,pt_d3,pt_d7,pt_d14');
  ok('same-day proposal: not due yet', rows(B.buildBoard([est('a', 0)], NOW, TOUCH)).length === 0);
  const d1 = rowOf(B.buildBoard([est('a', 1)], NOW, TOUCH), 'a');
  ok('day 1: the thank-you touch', d1 && d1.step.key === 'pt_d1' && d1.step.mode === 'touches14' && d1.step.label === 'Day 1 thank-you');
  const sent1 = est('a', 2, { lastEstimateNudgeAt: ago(1), estimateNudgeCount: 1 });
  ok('day 2 after the day-1 send: waiting', rows(B.buildBoard([sent1], NOW, TOUCH)).length === 0 && B.buildBoard([sent1], NOW, TOUCH).waiting === 1);
  const d3 = rowOf(B.buildBoard([est('a', 3, { lastEstimateNudgeAt: ago(2), estimateNudgeCount: 1 })], NOW, TOUCH), 'a');
  ok('day 3 after the day-1 send: the similar-job touch', d3 && d3.step.key === 'pt_d3');
  const d7 = rowOf(B.buildBoard([est('a', 7, { lastEstimateNudgeAt: ago(4), estimateNudgeCount: 2 })], NOW, TOUCH), 'a');
  ok('day 7 after two sends: the how-we-work touch', d7 && d7.step.key === 'pt_d7');
  const d14 = rowOf(B.buildBoard([est('a', 14, { lastEstimateNudgeAt: ago(7), estimateNudgeCount: 3 })], NOW, TOUCH), 'a');
  ok('day 14 after three sends: the pick-a-time touch', d14 && d14.step.key === 'pt_d14');
  const fin = B.buildBoard([est('a', 20, { lastEstimateNudgeAt: ago(6), estimateNudgeCount: 4 })], NOW, TOUCH);
  ok('after the day-14 send the row leaves the board as finished (the Re-engage queue takes it)', rows(fin).length === 0 && fin.done === 1);
  const late = rowOf(B.buildBoard([est('a', 40)], NOW, TOUCH), 'a');
  ok('40 days untouched: the day-14 wording, never a day-30 step', late && late.step.key === 'pt_d14');
  ok('touches never use est_follow_* keys', [1, 3, 7, 14, 40].every((d) => /^pt_d/.test(rowOf(B.buildBoard([est('a', d)], NOW, TOUCH), 'a').step.key)));
  ok('do-not-contact is still held back', B.buildBoard([est('a', 1, { doNotContact: true })], NOW, TOUCH).held === 1);
}

console.log('3. the four wordings');
{
  const NAMES = ['No Big Deal Home Solutions'];
  const BAD = /\b(licensed|in-house|employees?|claims?|insur\w*|adjusters?|coverage|deductibles?|aob|assign\w*|negotiat\w*|handle|guarantee\w*|free|prices?|cost|discount|deposits?|waiv\w*|rebates?|deadline|limited time|act now|today only|matching|easy)\b|\$|[<>]/i;
  ok('positive control: the scan catches each banned idea', ['We handle your claim', 'free estimate', 'limited time offer', '$500', 'an easy fix', 'matching shingles'].every((s) => BAD.test(s)));
  T.TEMPLATE_KEYS.forEach((k, i) => {
    const t = T.TEMPLATES[k];
    const d = PD.buildLeadTextDraft(k, { firstName: 'ZZ_QA' }, NAMES);
    ok(k + ': the callable accepts it', PD.isTemplateKey(k));
    ok(k + ': builds with the business name and STOP line, within the text limit', d.body && /No Big Deal Home Solutions/.test(d.body) && d.body.endsWith(L.STOP_LINE) && d.body.length <= L.SMS_MAX, JSON.stringify(d));
    ok(k + ': passes the Kentucky wording gate, no banned word', !L.claimWordingProblem(d.body) && !BAD.test(t.line) && !PD.FORBIDDEN_IN_TEMPLATE.test(t.line));
    ok(k + ': day matches the cadence', t.day === T.CADENCE_DAYS[i]);
    ok(k + ': client line is the server line, word for word', B.TOUCH_LINES[i] === t.line);
  });
  const e = B.emailCopy(0, 'cash', 'Maria', 'Acme Roofing', 'Pat', 'touches14');
  ok('email copy in touch mode uses the touch line', e.body.indexOf(B.TOUCH_LINES[0]) !== -1 && e.body.indexOf(B.LINES[0]) === -1);
  ok('email copy with no mode is today\'s wording', B.emailCopy(0, 'cash', 'Maria', 'Acme Roofing', 'Pat').body.indexOf(B.LINES[0]) !== -1);
}

console.log('4. the Follow-up board passes the cadence through');
{
  const off = FU.buildFollowUps([est('a', 1)], NOW, {});
  const on = FU.buildFollowUps([est('a', 1)], NOW, { cadence: 'touches14' });
  const quiet = (o) => o.sections.filter((s) => s.key === 'quiet')[0].rows;
  ok('flag off: a 1-day-old proposal is not in "Estimates sent, no answer"', quiet(off).length === 0);
  ok('flag on: it is, with the day-1 touch key', quiet(on).length === 1 && quiet(on)[0].templateKey === 'pt_d1');
}

console.log('5. source guards');
{
  const cb = strip(fs.readFileSync(path.join(ROOT, 'functions/pixel-draft.js'), 'utf8'));
  ok('the callable checks proposalTouches for pt_* keys', /ProposalTouch\.TEMPLATE_KEYS\.indexOf\(template\)[\s\S]{0,400}\.proposalTouches\)[\s\S]{0,200}feature_off/.test(cb));
  const board = strip(fs.readFileSync(path.join(ROOT, 'docs/pro/js/estimate-follow-board.js'), 'utf8'));
  ok('the browser picks the touch cadence from the proposalTouches flag only', /function cadenceMode\(\)[\s\S]{0,200}enabled\(TOUCH_FLAG\)/.test(board) && /TOUCH_FLAG = 'proposalTouches'/.test(board));
  const fub = strip(fs.readFileSync(path.join(ROOT, 'docs/pro/js/follow-up-board.js'), 'utf8'));
  ok('the Follow-up board reads the same cadence', /cadence: cadenceMode\(\)/.test(fub));
  const tpl = fs.readFileSync(path.join(ROOT, 'functions/proposal-touch-templates.js'), 'utf8');
  ok('the templates file has no send path', !/sendSms|sms_log|twilio|sendEmail|\.add\(|\.set\(/i.test(strip(tpl)));
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) process.exit(1);

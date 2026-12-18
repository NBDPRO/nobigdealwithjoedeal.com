#!/usr/bin/env node
/**
 * Referral thank-you is a company setting, blank by default (Joe, 2026-12-16).
 *
 * docs/pro/js/post-job-drafts-logic.js used to hard-code REFERRAL_BONUS_USD =
 * 100 into the referral-ask draft. Joe has not set any referral reward, so the
 * amount is now companyProfile.referrals.rewardUsd (Settings > Company Profile
 * > Referral Thank-You), blank by default:
 *   - blank / missing: the referral draft names no dollar amount at all;
 *   - set (whole dollars, 1 to 100): the draft states that flat amount once,
 *     the same on an insurance job (Kentucky KRS 367.628(2) caps it at $100);
 *   - the draft code credits, pays, promises on its own or sends nothing.
 * functions/referral-rewards.js (the server credit) is NOT changed here.
 *
 * Run: node tests/referral-reward-setting-2026-12-16.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const D = require(path.join(ROOT, 'docs/pro/js/post-job-drafts-logic.js'));
const CW = require(path.join(ROOT, 'docs/pro/js/claim-wording-filter.js'));
let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); failed++; }
}
const lead = { id: 'L1', firstName: 'Pat', email: 'pat@example.org', phone: '(859) 555-0100', tcpaConsentText: 'consent v1' };
const LINK = 'https://x.test/refer?code=PAT-1';
const all = (d) => [d.email && d.email.subject, d.email && d.email.body, d.text].filter(Boolean).join(' ');

console.log('blank by default');
ok('no built-in amount: the old constant is gone', D.REFERRAL_BONUS_USD === undefined);
[undefined, null, {}, { referrals: {} }, { referrals: { rewardUsd: '' } }, { referrals: { rewardUsd: null } }, { referrals: { rewardUsd: 0 } }]
  .forEach((p, i) => ok('blank profile ' + i + ' resolves to no amount', D.rewardUsd(p) === null));
const blank = D.build('referral', lead, { link: LINK, company: 'Test Roofing Co', rewardUsd: D.rewardUsd({ companyName: 'Test Roofing Co' }) });
ok('blank setting: no dollar amount anywhere in the email or text', !/\$\s?\d|\d+\s?(dollars|usd)/i.test(all(blank)));
ok('blank setting: no reward, thank-you or bonus promised', !/thank-you|bonus|reward|credit|paid in full|gift/i.test(all(blank)));
ok('blank setting: no "set in Settings" note either', !/Settings/.test(blank.notes.join(' ')));
ok('blank setting: still a usable ask with the customer link', blank.text.includes(LINK) && blank.email.body.includes(LINK) && /Reply STOP to opt out\.$/.test(blank.text));
ok('no opts at all behaves like blank', all(D.build('referral', lead, { link: LINK })) === all(D.build('referral', lead, { link: LINK, rewardUsd: '' })));

console.log('when a company sets an amount');
ok('whole dollars resolve', D.rewardUsd({ referrals: { rewardUsd: 50 } }) === 50 && D.rewardUsd({ referrals: { rewardUsd: '75' } }) === 75 && D.rewardUsd({ referrals: { rewardUsd: '$100' } }) === 100);
ok('over the Kentucky $100 cap, fractions, negatives and words resolve to no amount',
  [150, 100.5, 12.5, -5, 'abc', true, [100]].every((v) => D.rewardUsd({ referrals: { rewardUsd: v } }) === null));
const set = D.build('referral', lead, { link: LINK, company: 'Test Roofing Co', rewardUsd: 50 });
ok('states the set amount once, with the paid-in-full condition', /When their job is completed and paid in full, we send you a \$50 thank-you\./.test(set.text) && (all(set).match(/\$\d+/g) || []).length === 2 && (set.text.match(/\$\d+/g) || []).length === 1);
ok('the rep is told the amount comes from Settings and nothing is credited or paid here', /set in Settings/.test(set.notes.join(' ')) && /Nothing is credited or paid/.test(set.notes.join(' ')));
ok('an amount over $100 passed straight in is still not stated', !/\$/.test(all(D.build('referral', lead, { link: LINK, rewardUsd: 101 }))));
const ins = D.build('referral', Object.assign({}, lead, { jobType: 'insurance', insuranceCarrier: 'Any Mutual' }), { link: LINK, company: 'Test Roofing Co', rewardUsd: 50 });
ok('insurance job: same wording and amount', all(ins) === all(set));
ok('KY: never tied to a deductible, claim, insurer, discount or review', !/deductible|claim|insur|discount|rebate|waive|review|rating/i.test(all(set)));
ok('claim-wording filter finds nothing in the set draft or its notes', CW.scanText(all(set) + ' ' + set.notes.join(' ')).length === 0);
ok('review ask never carries the amount, set or not', !/\$\d/.test(all(D.build('review', lead, { link: 'https://g.page/r/abc', rewardUsd: 100 }))));

console.log('Settings field');
const html = readSrc('docs/pro/dashboard.html');
ok('Settings has a blank-by-default whole-dollar box capped at 100', /<input type="number" id="cp_referrals_rewardUsd" min="1" max="100" step="1" placeholder="None"/.test(html));
// Run the module's own save and load lines against a fake form.
const mod = readSrc('docs/pro/js/dashboard-bootstrap.module.js');
const saveStart = mod.indexOf('// Referral thank-you (2026-12-16)');
const saveEnd = mod.indexOf('\n', mod.indexOf('out.referrals = { rewardUsd: rrUsd }', saveStart));
const loadStart = mod.indexOf('const rr = p.referrals || {};');
const loadEnd = mod.indexOf('\n', mod.indexOf("rrEl.value = rr.rewardUsd", loadStart));
ok('save and load lines found', saveStart > 0 && saveEnd > saveStart && loadStart > 0 && loadEnd > loadStart);
function save(boxValue, stored) {
  const ctx = { out: {}, window: { _companyProfile: stored ? { referrals: { rewardUsd: stored } } : {} },
    document: { getElementById: (id) => (id === 'cp_referrals_rewardUsd' ? { value: boxValue } : null) } };
  vm.runInNewContext(mod.slice(saveStart, saveEnd), ctx);
  return ctx.out;
}
ok('untouched blank box on a blank company stores nothing', !('referrals' in save('', null)));
ok('a whole-dollar amount is stored as a number', JSON.stringify(save('75', null).referrals) === '{"rewardUsd":75}');
ok('over 100, zero or a fraction stores nothing for a blank company', ['150', '0', '12.5', 'abc'].every((v) => !('referrals' in save(v, null))));
ok('clearing the box clears a stored amount', JSON.stringify(save('', 75).referrals) === '{"rewardUsd":null}');
function load(p) {
  const el = { value: 'stale' };
  vm.runInNewContext(mod.slice(loadStart, loadEnd), { p, document: { getElementById: (id) => (id === 'cp_referrals_rewardUsd' ? el : null) } });
  return el.value;
}
ok('the box loads blank for a company with no setting, and the amount when set', load({}) === '' && load({ referrals: { rewardUsd: null } }) === '' && load({ referrals: { rewardUsd: 75 } }) === 75);

console.log('nothing credited, paid or sent');
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
// job-closeout.js's own lead ticks (the cost "none" tick, 2026-12-17, and the review-received
// tick, 2026-12-16) are lead writes, not draft code; their own suites pin what they write.
const ticks = (s) => s.replace(/async function markCostNone[\s\S]*?\n  \}\n/, '').replace(/async function markReviewReceived[\s\S]*?\n  \}\n/, '');
const draftCode = strip(readSrc('docs/pro/js/post-job-drafts-logic.js')) + strip(ticks(readSrc('docs/pro/js/job-closeout.js')));
ok('the draft code writes no reward status, no ledger, no send', !/referralReward|rewardsOwed|setDoc|updateDoc|addDoc|sendSMS|sendEmail|fetch\(|httpsCallable/.test(draftCode));

console.log('on the finished-job card');
function sandbox(profile) {
  const panel = { innerHTML: '', hidden: true, handlers: {}, addEventListener(n, f) { this.handlers[n] = f; } };
  const sent = [];
  const win = {
    document: { getElementById: (id) => (id === 'closeoutPanel' ? panel : null) },
    _currentLead: Object.assign({}, lead, { stage: 'closed', reviewRequested: true }), _customerPhotos: [{ phase: 'after' }],
    _companyProfile: profile,
    NBDRevenue: { cached: () => [{ leadId: 'L1', status: 'sent', balanceDue: 0 }] },
    ReviewEngine: { paidInFullFor: () => true, getReviewLink: async () => 'https://g.page/r/abc', referralLinkFor: async () => LINK },
    NBDComms: { sendSMS: () => sent.push('sms'), sendEmail: () => sent.push('email') },
    showToast() {}
  };
  win.window = win;
  vm.runInNewContext(readSrc('docs/pro/js/post-job-drafts-logic.js'), win);
  vm.runInNewContext(readSrc('docs/pro/js/job-closeout.js'), win);
  return { win, panel, sent };
}
const target = (k) => ({ closest: () => ({ hasAttribute: (a) => a === 'data-jco-draft', getAttribute: () => k }) });
(async () => {
  for (const [label, profile, expect] of [
    ['company with no setting: no amount on the card', { companyName: 'Test Roofing Co' }, null],
    ['no company profile loaded: no amount on the card', undefined, null],
    ['company set $40: the card draft says $40', { companyName: 'Test Roofing Co', referrals: { rewardUsd: 40 } }, '$40'],
    ['company stored $250: over the cap, no amount', { companyName: 'Test Roofing Co', referrals: { rewardUsd: 250 } }, null]
  ]) {
    const s = sandbox(profile);
    s.win.JobCloseout.render();
    s.panel.handlers.click({ target: target('referral') });
    await new Promise((r) => setTimeout(r, 10));
    const html2 = s.panel.innerHTML;
    const shown = html2.includes('code=PAT-1');
    ok(label, shown && (expect ? html2.includes(expect + ' thank-you') && (html2.match(/\$\d+ thank-you/g) || []).length >= 1 : !/\$\d/.test(html2)) && s.sent.length === 0);
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();

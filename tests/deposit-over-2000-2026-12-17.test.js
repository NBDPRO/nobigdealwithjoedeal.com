/**
 * tests/deposit-over-2000-2026-12-17.test.js — the cash deposit threshold is
 * "at or under → no deposit", "over → 50%".
 *
 * Joe (Dec 14 2026, confirmed Dec 17): jobs OVER $2,000 take 50% to start; a
 * job of EXACTLY $2,000 is paid in full at completion. Until this change the
 * rule read "under $2,000 none, $2,000 and up 50%", so a $2,000.00 job asked
 * for a $1,000 deposit at signing.
 *
 * Covers, through the real code:
 *   1. both mirrors (docs/pro/js + functions/) are byte-identical
 *   2. the boundary cents 199999 / 200000 / 200001 in BOTH mirrors
 *   3. a tenant-configured threshold: the tenant's exact amount gets no
 *      deposit, one cent over takes the tenant's percentage; a 0 threshold
 *      still takes a deposit on every job
 *   4. the policy statement ("of $2,000 or less" / "over $2,000") in both
 *      mirrors, the company-profile fallback literal and Ask Joe's fallback
 *   5. the bot rules reference (agent-mcp-logic) says over $2,000
 *   6. the Settings label reads "No deposit at or under ($)"
 *   7. untouched: Ohio over $25,000 (10% cap) and Kentucky insurance
 *      (nothing at signing)
 *
 * Plain node, no functions/ packages needed.
 * Run: node tests/deposit-over-2000-2026-12-17.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? ' — ' + detail : '')); }
}
function section(s) { console.log('\n' + s); }

const CLIENT = require(path.join(ROOT, 'docs/pro/js/deposit-rule.js'));
const SERVER = require(path.join(ROOT, 'functions/deposit-rule.js'));
const MIRRORS = [['browser', CLIENT], ['server', SERVER]];

section('1. mirrors');
ok('docs/pro/js/deposit-rule.js and functions/deposit-rule.js are byte-identical',
  read('docs/pro/js/deposit-rule.js') === read('functions/deposit-rule.js'));

section('2. NBD boundary cents, both mirrors');
MIRRORS.forEach(([name, R]) => {
  const under = R.compute({ totalCents: 199999, mode: 'cash' });
  ok(name + ': $1,999.99 → no deposit, all on completion',
    under.rule === 'cash-none' && under.depositCents === 0 && under.balanceCents === 199999, JSON.stringify([under.rule, under.depositCents]));

  const at = R.compute({ totalCents: 200000, mode: 'cash' });
  ok(name + ': exactly $2,000.00 → no deposit (rule cash-none)',
    at.rule === 'cash-none' && at.depositCents === 0, JSON.stringify([at.rule, at.depositCents]));
  ok(name + ': exactly $2,000.00 → the whole $2,000 is due at completion',
    at.balanceCents === 200000 && at.rows.length === 1 && at.rows[0].amountCents === 200000 && at.rows[0].due === 'On completion',
    JSON.stringify(at.rows));
  ok(name + ': exactly $2,000.00 → summary "No deposit. The full $2,000 is due on completion."',
    at.summary === 'No deposit. The full $2,000 is due on completion.', at.summary);

  const over = R.compute({ totalCents: 200001, mode: 'cash' });
  ok(name + ': $2,000.01 → 50% deposit ($1,000 on the $25 step), balance $1,000.01',
    over.rule === 'cash-percent' && over.depositCents === 100000 && over.balanceCents === 100001,
    JSON.stringify([over.rule, over.depositCents, over.balanceCents]));
});

section('3. tenant-configured threshold');
const TENANT = { CASH_NO_DEPOSIT_UNDER_CENTS: 300000, CASH_DEPOSIT_PCT: 40, CASH_DEPOSIT_ROUND_TO_CENTS: 100 };
MIRRORS.forEach(([name, R]) => {
  const a = R.compute({ totalCents: 299999, mode: 'cash', config: TENANT });
  const b = R.compute({ totalCents: 300000, mode: 'cash', config: TENANT });
  const c = R.compute({ totalCents: 300001, mode: 'cash', config: TENANT });
  ok(name + ': tenant $3,000 threshold — $2,999.99 no deposit', a.depositCents === 0 && a.rule === 'cash-none');
  ok(name + ': tenant $3,000 threshold — exactly $3,000.00 no deposit', b.depositCents === 0 && b.rule === 'cash-none', JSON.stringify([b.rule, b.depositCents]));
  ok(name + ': tenant $3,000 threshold — $3,000.01 takes 40% ($1,200)', c.rule === 'cash-percent' && c.depositCents === 120000, JSON.stringify([c.rule, c.depositCents]));
  const zero = R.compute({ totalCents: 10000, mode: 'cash', config: { CASH_NO_DEPOSIT_UNDER_CENTS: 0, CASH_DEPOSIT_PCT: 30, CASH_DEPOSIT_ROUND_TO_CENTS: 100 } });
  ok(name + ': tenant threshold 0 still takes its 30% on a $100 job', zero.rule === 'cash-percent' && zero.depositCents === 3000, JSON.stringify([zero.rule, zero.depositCents]));
});

section('4. the policy statement');
MIRRORS.forEach(([name, R]) => {
  const pol = R.policyText();
  ok(name + ': "Cash jobs of $2,000 or less: no deposit — payment in full on completion."',
    pol.indexOf('Cash jobs of $2,000 or less: no deposit — payment in full on completion. ') === 0, pol.slice(0, 120));
  ok(name + ': "Cash jobs over $2,000: 50% deposit", by state, "balance on completion."',
    pol.indexOf('Cash jobs over $2,000: 50% deposit before work begins in Ohio, or at contract signing in Kentucky, balance on completion. ') > 0, pol.slice(0, 200));
  ok(name + ': the old "under $2,000" / "$2,000 or more" wording is gone',
    pol.indexOf('Cash jobs under $2,000') === -1 && pol.indexOf('$2,000 or more') === -1);
  const t = R.policyText(TENANT);
  ok(name + ': a tenant threshold reads "of $3,000 or less" / "over $3,000: 40%"',
    /Cash jobs of \$3,000 or less: no deposit/.test(t) && /Cash jobs over \$3,000: 40% deposit/.test(t), t.slice(0, 200));
});
ok('policyText is the same sentence in both mirrors', CLIENT.policyText() === SERVER.policyText());
const ASK = require(path.join(ROOT, 'docs/pro/js/ask-joe-rules.js'));
ok('Ask Joe fallback deposit text === policyText()', ASK.FALLBACK_DEPOSIT === CLIENT.policyText(), ASK.FALLBACK_DEPOSIT.slice(0, 160));
const cp = read('docs/pro/js/company-profile.js');
ok('company-profile.js fallback literal says "of $2,000 or less" and "over $2,000"',
  cp.indexOf("'Cash jobs of $2,000 or less: no deposit — payment in full on completion. ' +") !== -1 &&
  cp.indexOf("'Cash jobs over $2,000: 50% deposit before work begins in Ohio, or at contract signing in Kentucky, balance on completion. ' +") !== -1 &&
  cp.indexOf('Cash jobs under $2,000') === -1);

section('5. bot rules reference');
const L = require(path.join(ROOT, 'functions/agent-mcp-logic.js'));
const dep = L.rulesReference().deposit;
ok('NBD rules_reference: cash_2000_or_less = no deposit', dep.cash_2000_or_less === 'no deposit', JSON.stringify(dep));
ok('NBD rules_reference: cash_over_2000 = 50%, with each state\'s date', dep.cash_over_2000 === '50% before work begins in Ohio, at signing in Kentucky', JSON.stringify(dep));
ok('NBD rules_reference: the old cash_2000_and_up key is gone (it said $2,000 itself takes 50%)',
  !('cash_2000_and_up' in dep) && !('cash_under_2000' in dep));
ok('NBD rules_reference: Ohio and Kentucky lines still there', /OVER \$25,000/.test(dep.ohio_over_25000 || '') && /nothing due at signing/.test(dep.insurance || ''));
const tdep = L.rulesReferenceFor({ isNbd: false, profile: { businessRules: { deposit: { depositPct: 30, noDepositUnderCents: 100000 } } } }).deposit;
ok('tenant rules_reference: no_deposit_at_or_under carries the tenant amount (dollars)',
  tdep && tdep.cash_deposit_pct === 30 && tdep.no_deposit_at_or_under === 1000 && !('no_deposit_under' in tdep), JSON.stringify(tdep));

section('6. Settings label (CRM, internal)');
const st = read('docs/pro/js/tenant-rules-settings.js');
ok('Business rules label reads "No deposit at or under ($)"', st.indexOf('<span>No deposit at or under ($)</span>') !== -1 && st.indexOf('<span>No deposit under ($)</span>') === -1);
ok('the stored field name is unchanged (noDepositUnderCents)', st.indexOf('noDepositUnderCents: Math.round((under || 0) * 100)') !== -1);

section('7. untouched rules');
MIRRORS.forEach(([name, R]) => {
  const oh = R.compute({ totalCents: 3000000, mode: 'cash', state: 'OH' });
  ok(name + ': Ohio $30,000 cash job still capped at 10% ($3,000) at signing', oh.depositCents === 300000, String(oh.depositCents));
  const ky = R.compute({ totalCents: 200000, mode: 'insurance', deductible: 1000, state: 'KY' });
  ok(name + ': Kentucky insurance job still nothing at signing', ky.depositCents === 0 && ky.kyHold === true);
  const ins = R.compute({ totalCents: 200000, mode: 'insurance', deductible: 1000 });
  ok(name + ': insurance (not KY) at $2,000: all of it when the work is complete (2026-12-27)', ins.depositCents === 0 && ins.label === 'Due when the work is complete', String(ins.depositCents));
});

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);

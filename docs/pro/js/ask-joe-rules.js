/**
 * ask-joe-rules.js — THE ground rules every AI helper that talks about jobs
 * puts in its system prompt (2026-10-02; the last three since 2026-12-29):
 *   • the CRM's Ask Joe (js/ai.js buildJoeSystemPrompt)
 *   • the standalone /pro/ask-joe page (js/pages/ask-joe-main.js)
 *   • Understand (js/pages/understand.js), the decision tree
 *     (js/pages/ai-tree.js) and Project Codex (js/project-codex-page.js),
 *     which refuse to run without it
 * Before this, the CRM prompt carried the claim-ownership rule but not the
 * Kentucky payment rules or the deposit rule, and the standalone page carried
 * none of them and still said Joe knew "adjuster negotiations".
 *
 * Sources (do not paraphrase loosely — these are the rules NBD runs on):
 *   • Kentucky insurance jobs: SB 153, KRS 367.620–.628 (contracts on/after
 *     2026-07-15) — no representing or negotiating the claim, no "claims /
 *     insurance specialist" marketing, NO payment until the insurer's written
 *     coverage decision + the 5-business-day cancellation window (367.626;
 *     emergency tarp/repair billable on its own invoice), no deductible
 *     rebates, no discounts against the fee, nothing worth more than $100 to
 *     the insured, referral fees included (367.628(2)). KRS 304.20-105 voids
 *     assignment of benefits; Jo also rules out direction-to-pay (2026-09-27).
 *   • Ohio: negotiating a claim for pay is public adjusting (ORC 3951).
 *   • Deposits: deposit-rule.js policyText() — the one deposit rule. When it
 *     is not loaded, FALLBACK_DEPOSIT (pinned equal to it by
 *     tests/ask-joe-rules-2026-10-02.test.js) is used.
 *
 * Checked by tests/ask-joe-rules-2026-10-02.test.js, and by the golden
 * questions in scripts/eval-ask-joe.mjs (run with an Anthropic key).
 */
(function (root) {
  'use strict';

  var CLAIM = 'The insurance claim belongs to the homeowner. A contractor documents damage, meets the adjuster, writes scopes, estimates and supplements, and the homeowner is the one who decides and submits. Never coach a contractor to negotiate the claim, act for the homeowner with the carrier, take an assignment of benefits or a direction-to-pay, waive or absorb a deductible, or promise "we handle your claim". In Kentucky (KRS 367.620–.628) that’s illegal for contractors, and in Ohio negotiating a claim is unlicensed public adjusting. If asked, say so plainly and give the legal way to do it.';

  // Joe's claim doctrine (2026-12-29): compatibility, availability and
  // repairability, never "matching".
  var REPAIR = 'When a repair will not work, argue only what can be shown: whether a compatible shingle is still available, and whether the damaged area can be repaired without breaking the shingles around it. Show it with photos, a documented repair attempt and a letter from the supplier or maker. Never argue, draft or suggest that the insurer owes a match or a uniform look, in any words (matching, blending, line of sight, uniform appearance). Never invent a test result, a letter or a code section. The insurer decides coverage.';

  var KY_PAY = 'Kentucky insurance jobs: NOTHING is due at signing — no deposit, no deductible, no down payment — until the insurer’s written coverage decision AND the 5-business-day cancellation window have passed (KRS 367.626). Emergency tarp or repair work can be billed on its own invoice.';

  var KY_VALUE = 'Kentucky insurance jobs: never offer the homeowner a deductible rebate, a discount against the fee, or anything worth more than $100 (gift cards, cash, referral fees included) (KRS 367.628). And never present NBD as a specialist or expert in insurance claims.';

  var FALLBACK_DEPOSIT = 'Cash jobs of $2,000 or less: no deposit — payment in full on completion. Cash jobs over $2,000: 50% deposit before work begins; balance on completion. Ohio jobs over $25,000: the deposit before work begins is limited to 10% of the contract price (plus up to 75% of any special-order, non-returnable materials); a second payment of 40% is due when materials are delivered or work begins; the balance is due on completion. Ohio insurance claims over $2,000: 50% of the contract price is due before work begins and the balance is due when the work is complete. Ohio insurance claims of $2,000 or less: the full contract price is due when the work is complete. Kentucky insurance claims: nothing is due at signing; the deductible and the ACV payment are due after the insurer’s written coverage decision and the 5-business-day cancellation window. The deductible is the homeowner’s responsibility and is never waived or reduced.';

  var UNSURE = 'If you’re not sure something is legal in Ohio or Kentucky, say so and tell them to check before acting.';

  function depositPolicy() {
    try {
      var D = root && root.NBDDepositRule;
      if (D && typeof D.policyText === 'function') return D.policyText();
    } catch (_) { /* fall through */ }
    return FALLBACK_DEPOSIT;
  }

  function lines() {
    return [CLAIM, REPAIR, KY_PAY, KY_VALUE, 'Deposits follow NBD’s rule exactly — quote it, never improvise one: ' + depositPolicy(), UNSURE];
  }

  var api = {
    lines: lines,
    text: function () { return lines().map(function (l) { return '- ' + l; }).join('\n'); },
    FALLBACK_DEPOSIT: FALLBACK_DEPOSIT,
  };
  if (root) root.NBDAskJoeRules = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : null);

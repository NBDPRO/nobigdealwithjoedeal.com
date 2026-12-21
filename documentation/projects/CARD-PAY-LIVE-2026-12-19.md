# Live credit card surcharge: the card page (2026-12-19, J-034)

> **Update 2026-12-21:** on-screen wording is "credit card fee" (Joe's pick over "surcharge") on the card page, the portal and the fee line; the addendum lead-in no longer prints "doing business as" (Joe: no d/b/a in print until the attorney confirms). Stripe's own receipt may still label the line "surcharge"; that text is Stripe's.

Joe, 2026-12-19: "get live card charging on asap." Builds on [card fee v1](CARD-FEE-V1-2026-11-18.md), whose rules (`computeCardFee`) decide every fee here.

**Switched off.** `CHARGING_LIVE` in `card-fee.js` (both copies) is still `false`. While it is false every new endpoint answers 404 `CARD_PAY_OFF` before reading anything, the portal shows no new button, and nothing about any existing payment changes.

## What it does

- **New homeowner page** `docs/pro/card-pay.html` (+ `docs/pro/js/card-pay.js`), opened from the portal's Balance card ("Pay by card"). Cards only, Stripe's Payment Element.
- **Server** `functions/card-pay.js` (three endpoints, portal-token auth like `portal.js`), rules in `functions/card-pay-logic.js`:
  1. `cardPayStart`: what is due now (`invoice-charge.js chargeDueNow`), a PaymentIntent for it with no fee. The client secret is never sent.
  2. `cardPayQuote`: the browser makes a PaymentMethod; the server reads its **funding type** (credit / debit / prepaid) from Stripe, attaches it, asks Stripe whether a surcharge is allowed on it (`amount_details.surcharge.status`, `maximum_amount`, API `2026-03-25.preview`), and works out the fee. Only then does the page show the line ("Credit card fee (3%): $X. Card total: $Y.") and the Pay button with the exact total.
  3. `cardPayConfirm`: the server confirms, only for the card that was quoted and the total the homeowner saw (`confirmRefusal`); 3-D Secure is handled by Stripe.js `handleNextAction`.
- **Fee** = 0 unless every gate passes: credit card (never debit, prepaid or unknown), not a Kentucky insurance job (unreadable state or source counts as one), a **completed e-sign envelope** of this company carries a `cardFeeTerms` stamp (`functions/card-fee-terms.js`: the contract really printed the credit card fee paragraph, at that percent; the fee then uses the lower of that and today's percent), `paymentTerms.cardFeePct` above 0, Stripe says the card can carry it, and the company's **private cost setting** exists. Then fee = the lower of 3% and the cost of accepting the card (`costCapCents`), never above Stripe's maximum.
- **Gates before any card is taken**: flag `docCardFeeV1` on, NBD platform account only (no Connect tenant), no Kentucky hold, a signed agreement (`pay-agreement-gate-logic.js`), no bank payment processing, something due now.
- **Money**: `stripe.js invoiceWebhook` credits the invoice the **principal only**; the fee goes on the payment entry (`cardFeeCents`, `cardFeePct`, `fundingType`), and a charge that does not match its quote gets `cardFeeReview: true`. The Stripe ledger links the charge (PaymentIntent `metadata.invoiceId`), never credits it twice, remembers the fee, and a refund puts only the principal share on the invoice's `refunds[]` (`cardFeeRefunded` beside it; pro rata, `refundSplit`).
- Check, ACH, wire, Zelle and cash never pass through the card page and are unchanged. The existing Pay Now link (Stripe's hosted page) is unchanged too and charges no surcharge (Stripe does not support surcharges on hosted invoices).

## Settings it reads (none are in this repo)

`cardFeeConfig/{companyId}` (Firestore, admin-only by default deny): `publishableKey` (Stripe `pk_live_…`), `costPctBps` and `costFixedCents` (what Stripe charges NBD per card payment, so the surcharge never exceeds the cost). Missing cost setting = no surcharge; missing key = the page refuses.

## Before switching on (Joe)

1. Notice of surcharging to Stripe (the acquirer) and to Visa, at least 30 days before the first surcharge (Visa's rule; Mastercard has its own). Ask Stripe support from the Dashboard how they take the notice for this account.
2. Attorney: Ohio and Kentucky surcharge rules, the "credit card fee" wording on the card page and receipt (Joe chose it over "surcharge" on 2026-12-21; Visa's rules use the word "surcharge", so the attorney should confirm it), and the PAY-7 contract paragraph (packet questions AQ12, AQ13).
3. Lincoln checks the card page and portal wording.
4. Set `cardFeeConfig/{NBD uid}` and `paymentTerms.cardFeePct` = 3, flip `docCardFeeV1`, then one reviewed commit sets `CHARGING_LIVE = true` in both copies.
5. Stripe test mode run first (test key in `cardFeeConfig`): a credit test card shows the fee, a debit test card shows none, the invoice is credited the principal.

## Which signed contracts count (update 2026-12-20)

The clause refs a document stamps (`PAY-7_V1`) do **not** show the fee paragraph printed: PAY-7 "Ways to pay" prints on every contract, its credit card fee parts only when `cardFeePct` is above 0 and the job is not Kentucky insurance. So contracts now carry their own stamp, `cardFeeTerms: { version: 1, pct, source, clauseSetVersion }`, on the e-sign envelope:

- **Built-in e-sign contract** (`sendEstimateEnvelope`, `esign-envelope.js`): stamped from the rendered clause set (`fromClauseSet`), only when the fee paragraph really printed (flag `docClauseSetV1` on, fee above 0, not Kentucky insurance).
- **Uploaded PDF template** (the 18-page agreement, draft PR #3540): `card-fee-terms.js appendAddendum` adds one page with the clause set's own fee paragraphs, word for word, after a one-line lead-in that names NBD (the only new wording, for Lincoln and the attorney), and a required homeowner initials box. **Wiring waits for #3540** (its `fillPdfTemplate` is not on main). The call, after `drawParagraphs` and before the envelope is written:

  ```js
  const CFT = require('./card-fee-terms');
  const ctx = DE.clauseContextFor(require('./ky-insurance-law'), lead, {});
  const feePct = CFT.addendumPct(profile, tenantKey, ctx, DE.isNbdTenant);
  let addendum = null;
  if (feePct) { addendum = await CFT.appendAddendum(bytes, feePct, ctx, winAnsiSafe); bytes = addendum.bytes; }
  // envelope: fields: plan.signerFields.concat(addendum ? [addendum.field] : []),
  //           ...(addendum ? { cardFeeTerms: addendum.cardFeeTerms } : {})
  ```

## Known limits

- Remote-link signing, in-person signing and deal-room acceptance do not stamp `cardFeeTerms` yet, so jobs signed only that way get **no** surcharge (fail closed).
- Refunds are made in the Stripe Dashboard; the person refunding includes the fee share (the CRM records the split).
- Tests: `tests/card-pay-live-2026-12-19.test.js`.

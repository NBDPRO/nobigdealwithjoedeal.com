# Two-option quotes (J-135 Part B), 2026-12-30

A Quick Quote can offer two whole choices, like a full roof or a repair. The customer picks one, and the picked price
becomes the quote and the job value. Joe, 2026-12-30: "Yes, make the trial", then "Build it".

**Switch:** `feature_flags/{uid or _default}.quickQuoteTwoOptions`, off. The browser hides the choice, and the server
refuses to send one or record a pick, while it is off. Turning it on needs Joe's OK, and so does each merge.

## The rule the code keeps

**Until someone picks, the quote has no price.** `grandTotal`, `amount` and `subtotal` are null and `lineItems` is empty.
The two prices live only in `quickQuote.twoOptions`. So the job value, a contract, an invoice and a card link find
nothing to take by mistake, and the two prices are never added up.

**A pick makes it an ordinary one-price Quick Quote** for that option, in one server transaction: the whole price in
every total, the house payment terms for that price, and what is included on the line a contract reads.

| Where | What |
|---|---|
| `docs/pro/js/two-option-logic.js` = `functions/two-option-logic.js` | the rules, the paper, the email, the record; pinned the same by the test |
| `docs/pro/js/two-option-editor.js` | the "Two options" side of the Quick Quote sheet; loaded only with the switch on, or for a quote that has two options |
| `functions/quick-quote.js` | preview, and the checks that count: switch, insurance, prices, wording |
| `tests/two-option-quotes-2026-12-30.test.js` | setup, paper and price checks |

```
quickQuote.twoOptions = { v: 1, recommended: 'a'|'b'|null, picked: null | { id, name, cents, atMs, by, uid },
                          options: [{ id: 'a', name, cents, items: [] }, { id: 'b', ... }] }
```

`quickQuote.options` is something else: the add-ons on top of one base price. The two never mix.

## Choices made

- **Cash jobs only.** Any sign of an insurance claim refuses it, in the browser and on the server
  (`ky-insurance-law.js`: the claim panel's own test, or any insurance signal). Not being able to check counts as insurance.
- **Joe picks which one is recommended, and the order.** "Joe recommends" on NBD's quotes; another company's says its own name.
- **Deposit:** the house rule for each option's own price (`QQ.defaultTerms`), so the quote, the contract and the
  first bill say the same. No typed terms and no sales tax on a two-option quote.
- **Good through:** 30 days, as any Quick Quote.
- **No card link** until there is one price.

## Three objections (a fresh reviewer, Joe's rule i), and what answers each

1. *Much of this exists (add-ons, package pages).* Only either/or jobs were missing, so that is all this adds.
2. *A contract locks the price on file.* No price is on file until the pick, the pick writes it first, and a contract is refused before then.
3. *A customer may think a tap hired Joe.* Every page and paper with the options says a pick is not signing or paying.

## Words a customer reads (Lincoln checks price and contract wording)

- "This quote has two options. Pick the one you want."
- "This tells Joe your choice. You aren't signing or paying anything yet."
- "Picking one tells Joe your choice. It isn't a signature or a payment."
- "Work will begin only after the homeowner and the contractor sign the final contract." (as on every quote)
- Payment terms and the card fee line come from Quick Quote unchanged.

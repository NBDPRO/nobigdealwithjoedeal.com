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
| `functions/quick-quote.js` | preview and send, and the checks that count: switch, insurance, prices, last day, wording |
| `functions/two-option-pick.js` | the pick: one transaction, for the customer (`submitPick`) or a phone call (`staffPick`), and what the customer's page draws (`pageView`) |
| `functions/two-option-gate.js` | no contract while a quote is unpicked; asked by `remote-signing.js`, `esign-envelope.js` (built and uploaded contracts), `in-person-signing-logic.js` and `deal-acceptance.js` |
| `docs/pro/js/two-option-page.js` | the two options on the customer's quote page (`estimate-view.html`) |
| `tests/two-option-quotes-2026-12-30.test.js` | setup, paper and price checks |
| `tests/two-option-pick-2026-12-30.test.js` | the pick, the contract block, the page, the email |
| `tests/two-option-crm-2026-12-30.test.js` | the lists, a pick told by phone, the contract stop in the browser, the timeline |

```
quickQuote.twoOptions = { v: 1, recommended: 'a'|'b'|null, picked: null | { id, name, cents, atMs, by, uid },
                          options: [{ id: 'a', name, cents, items: [] }, { id: 'b', ... }] }
```

`quickQuote.options` is something else: the add-ons on top of one base price. The two never mix.

## The pick

1. The email carries the customer's own project link (`portal-link-life.js`), pointed at their quote page. No link, no email.
2. A tap on "Pick this one" records nothing. It asks, and says a pick is not signing or paying. "Yes, this is my pick" sends it.
3. The server checks the link, the switch, the customer, insurance, the last day, and that the page was the current version.
   An older page is told the quote changed.
4. In one transaction: the quote becomes that option at its whole price, `jobValue` and `primaryEstimateId` follow, and the
   timeline and the bell say so. The same pick twice is recorded once. A different one afterwards is refused: they call.
5. A job already running on other work that is signed, or out to be signed, keeps its job value. The timeline says it was left.
6. Once a contract is out, signed or paid on, or an invoice was made from it, the pick can't change here.
7. The price and lines typed on an earlier contract form are cleared, so the next form opens with the picked price. A contract
   made before the pick is refused when it is sent.

The project page shows "$X or $Y" until then. With the switch off, a quote already sent still shows both options and says to call.

**Before switching it on:** the link is the customer portal's, so the portal has to be live, retested and OK'd by Joe first.

## In the CRM

- **Lists** say "$9,000 or $1,200" where the total goes, and "Waiting on their pick" or "Picked: ..." (`pickState` in
  `customer-estimate-rows.js`). It can't be made the primary estimate until it is picked. The pick does that itself.
- **Told by phone:** the Quick Quote sheet has a button for each option on a sent quote. It asks first, and the server records it
  (`quickQuote` action `pick`) at the price on the button. Before signing, "Switch to ..." changes it.
- **Papers:** the contract, proposal and work authorization stop with the reason while nothing is picked. A page opened before the
  pick is told to reload, because it still holds the old price. Other papers use the customer's next estimate.
- **Paper from before the pick**, or with no date on it, is refused when it is sent, resent or signed in person. An uploaded PDF counts
  as the contract when its title says contract, agreement, proposal, estimate, quote or work authorization, or when it carries the
  cancellation forms (`envelopeCheck`). Any other title, on a customer whose contract would be stopped: staff confirm it isn't one,
  and the envelope keeps who said so. What moves a job to Contract Signed (`envelopeIsContract`) is unchanged.
- **Signing in person:** a saved contract opened again is checked before the signature pads open (`_signGate`), so nobody signs a
  paper that is then thrown away. The server still refuses on its own.
- **A switched pick:** a page still holding the other option's price is told to reload before it makes a contract.
- **Prices past their last day:** the customer can't pick. Staff still can, on purpose, and the sheet says the prices ran out first.

## Choices made

- **Cash jobs only.** Any sign of an insurance claim refuses it, in the browser and on the server
  (`ky-insurance-law.js`: the claim panel's own test, or any insurance signal). Not being able to check counts as insurance.
- **Joe picks which one is recommended, and the order.** "Joe recommends" on NBD's quotes; another company's says its own name.
- **Deposit:** the house rule for each option's own price (`QQ.defaultTerms`), so the quote, the contract and the
  first bill say the same. No typed terms and no sales tax on a two-option quote.
- **Good through:** 30 days, as any Quick Quote, and 80 at most: the customer's link is made for 90.
- **Insurance on any open job** of the customer counts, not only on their card (`customerKind`, #3929).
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
- "Is this the one you want?" / "Yes, this is my pick" / "Go back"
- "You picked X. What happens next: 1. Joe sees your pick and calls you to go over the details. 2. You get the final contract
  for this option to read and sign." then the payment terms, "You haven't signed or paid anything." and the contract sentence.
- "These prices have run out. For an updated quote, call Joe at ..." and "To tell us which one you want, call Joe at ..."
- Project page: "Open it to see what each one includes and pick the one you want. Picking isn't signing or paying." and, after
  the pick, "Nothing is signed yet. Go over the details with Joe, then you get the contract to read and sign."
- The email signs off "Joe Deal / No Big Deal Home Solutions" (Joe, 2026-12-30). The PDF and contracts keep the LLC name.
- Payment terms and the card fee line come from Quick Quote unchanged.

# Quick Quote: fixes from the Dec 14 live quote test (2026-12-14, J-021)

Jo ran a live sales test on CRM record NBD-9417 on Dec 14: a small leak repair,
three flat-price lines and one optional add-on, quoted in front of the customer
and sent by email from the CRM. The CRM could not do it in under a minute. This
note covers the first fix (P1, Quick Quote). The other bugs from the same test
(email button, lead email mapping, photo cap and phases, templates, estimate
builder, console errors) get their own draft PRs and their own sections below
as they land.

## What Quick Quote is

A **Quick Quote** button sits first in the Estimates header on the customer
page (Build Estimate stays, as a ghost button next to it). It opens one sheet:

- **Customer**: read-only, filled from the record (name, address, email, phone,
  CRM id). A missing email shows a warning instead of a blank field.
- **Lines**: free text plus one flat price each. No catalog, quantities, units
  or hours.
- **Options**: the same, shown in their own list, left out of the base total,
  with a "total with option" line.
- **Tax**: off by default; a checkbox and a % field turn it on. There is no
  overhead and profit line at all.
- **Dates, intro note, payment terms**: quote date (today), valid through
  (30 days), and terms filled from the rule: over $2,000 is 50% to schedule and
  the balance at completion, $2,000 or less is due at completion, and a
  Kentucky insurance job is $0 at signing (the server decides KY; the terms are
  read-only there).
- **Photos**: up to six of the record's photos, each with a caption, on a
  photo page.
- **Preview PDF**: the proposal page in a sandboxed frame.
- **Save quote**: saves to `estimates` with `type: 'quick_quote'`, its total and
  status, so it shows in the record's Estimates list (a row click reopens it).
- **Save and open send screen**: the send screen.

The logic is one file used by both sides, `docs/pro/js/quick-quote-logic.js`,
copied byte-for-byte to `functions/quick-quote-logic.js` (a test keeps them the
same). Money is in cents throughout.

## The PDF

Header "No Big Deal Solutions LLC", info@nobigdealwithjoedeal.com,
(859) 420-7382, nobigdealwithjoedeal.com; the lines, options and totals; the
terms; the photo page when photos are picked; an acceptance block with a box
for the base work, a box for each option, and signature and date lines; signed
off "Joe Deal, Owner". The server renders it (`quickQuote` endpoint,
`render-pdf.js`).

Every quote's text is checked against the customer-document word list before
it can be sent: licensed, lifetime, warranty years, pledge, inspection (say
Roof Check), insurance, claim, adjuster, storm, matching, d/b/a, hourly, O&P,
costs, the old company name, and Yelp. The same check runs in the sheet as a
warning and on the server as a hard stop.

## The send screen and the From address

The send screen shows **From**, **Reply-to** and **To** before anything can be
sent. For NBD it reads From `Joe Deal <jd@nobigdealwithjoedeal.com>`, reply-to
jd@. The mail goes out through the CRM's own mail service (Resend), not
through the iCloud Mail app, so it will not show in iCloud's Sent folder;
replies come back to jd@. The screen says this in one line.

To is always the record's email; the server refuses a changed recipient or a
changed From. Do-not-contact records, viewer roles and other companies' records
are refused. The send is rate limited, goes through `MessagingControls.guardEmail`
like every other customer sender, and is logged in `email_log`.

## The card payment link (test mode only)

"Make test card link" creates a Stripe Payment Link for the deposit, the base
total or the total with the option, plus a 3% card fee line. It only works with
a test key (`sk_test_` / `rk_test_`); with a live key it refuses unless the
environment flag `QUICK_QUOTE_LIVE_LINKS` is `on`, which is not set anywhere.
If the quote changes after a link was made, the link is marked stale and the
send is refused until a new link is made.

**Open question for Jo:** a Payment Link cannot tell a credit card from a debit
card, so the 3% fee would also be charged to debit payers. That conflicts with
the earlier credit-only fee rule and with card-network rules on debit
surcharges. Nothing live is on; this needs Jo's call before it ever is.

**Not built:** a Stripe webhook that marks a quote paid when its link is paid.

## How it was tested

`tests/quick-quote-2026-12-14.test.js` (91 checks, in the node bucket): money
parsing, totals, opt-in tax, terms, card fee and link plans, the banned-word
list, the PDF strings and escaping, KY handling, the email, the saved record,
the page wiring (no `innerHTML`, sandboxed preview, Quick Quote first, deferred
scripts, one orange button, From shown before Send), and the server with fakes
(live key refused, recipient or sender changed, do-not-contact, viewer role,
another company, banned wording, stale link, non-Stripe link). The customer
sender is registered in `email-suppression.js`, the guarded-senders test and the
outbound-template scan.

## Files

- `docs/pro/js/quick-quote-logic.js`, `functions/quick-quote-logic.js`
- `docs/pro/js/quick-quote.js`, `docs/pro/css/quick-quote.css`
- `functions/quick-quote.js` (`quickQuote`, listed in `functions/FUNCTIONS_INDEX.md`)
- `docs/pro/customer.html`, `docs/pro/js/customer-bootstrap.module.js`

## Update 2026-12-14 (later): the card fee and the other bugs

**Card fee.** Joe chose to keep the 3% fee on every card payment, debit
included, and to tell debit payers about a no-fee way to pay. When the quote
email carries a card link, it adds: "Paying with a debit card? You can pay by
check or bank transfer (ACH) instead, with no card fee."

The rest of the Dec 14 bugs are in the same draft PR, one commit after
Quick Quote.

- **Bug 14, customer Email button.**
  - **Portal link:** the "[portal link]" placeholder is gone from the card and
    the review sheet. A ticked "add their portal link" box puts the real link at
    the end when it sends (`SmartFollowup.splitPortalLink`).
  - **From line:** the sheet shows From and Reply-to, read with a new read-only
    `{peek:'sender'}` branch of `sendEmail`. That branch needs a deploy; until
    then the sheet says it could not check.
  - **Quote button:** the sheet offers "Open quote" (the newest Quick Quote) or
    "Make a Quick Quote". Quick Quote's send screen attaches the PDF and the card
    link. Builder estimates still cannot be attached to the plain email.
- **Bug 1, Thumbtack email.**
  - `thumbtack-logic.findEmail` finds the address in more payload shapes.
  - A repeat delivery fills a blank email.
  - Edit Info fills a blank email from another field and asks the rep to Save.
  - `scripts/backfill-thumbtack-lead-email.js` is a dry run by default (it
    writes only with `--apply --yes`, and that run needs Joe's OK).
- **Bug 13, Log Estimate.**
  - Log Estimate takes optional line rows, each with words and a flat price. The
    total is their sum in cents (`log-estimate-lines.js`, lazy-loaded).
  - The proposal check reloads the estimate list before it refuses. The likely
    cause was a stale list right after a save; it was not reproduced live.
- **Bugs 2 to 4, photos.**
  - **No cap:** the silent 25-photo cap is gone. Previews are blob URLs, so
    memory does not grow with the batch.
  - **Speed:** uploads run 3 at a time, and the sheet says it can be closed. A
    leave-page warning shows while a batch runs; iPhone Safari ignores it.
  - **Phase:** a Before / During / After picker sits in the upload sheet and
    defaults to the tab in view, else During. The phase can be changed afterwards
    in Edit Photo or the bulk bar, as before.
- **Bugs 5 and 6, templates and Build Estimate.**
  - The dashboard now waits for the lead to load before it opens templates or
    the builder from a customer, so both are prefilled.
  - The customer header's Estimate action opens Quick Quote.
- **Bug 7, estimate builder.**
  - It has custom text lines with a flat price and optional add-ons (listed
    apart, not in the total), plus O&P and tax boxes.
  - The boxes default off only for a new estimate that starts from a custom
    line. The engine's defaults and every pricing suite are unchanged.
  - A saved draft restores only for the customer and estimate it belongs to.
- **Bug 8, layering:** the builder's header (the Full editor toggle) sits above
  the Jump-to sheet.
- **Bug 9, Job Templates preview.**
  - No hourly lines or HR units on paper, and the O&P is spread into the lines.
  - Tax is off unless ticked, and the company name comes from the tenant
    profile.
  - A "Prepared for" block shows when a customer is tied. "Save to customer"
    saves the estimate, and "Send" opens Quick Quote with the lines.
  - The 108 template descriptions still hold banned words, so Quick Quote's
    wording check stops Send until the descriptions are rewritten.
- **Bug 10, template search:** each word is matched across name, description,
  category and tags. Typing no longer rebuilds the search box.
- **Bug 11, junk estimates.**
  - Hidden, never deleted: a total of $1 or less, "(COPY)" in the name, or the
    word TEST. Signed, sent, viewed, shared and primary estimates are never
    hidden.
  - A "Show N hidden" toggle is on the customer page and the dashboard list.
- **Bug 12, console errors.**
  - **Firestore:** the customer page was the one CRM page still on Firestore's
    default streaming transport. It now uses long polling like the dashboard.
    The 400s were most likely stale stream sessions, which the server answers
    with 400; a bad query or a rules refusal comes back as 200.
  - **Cloudflare:** the 401s are not from CRM code. No CRM page loads Turnstile.
    They are most likely Turnstile's documented private-access-token probe,
    carried over from a marketing page with Preserve log on, or from an
    extension.

**Still open:**
- O&P rows and HR units still print on saved builder estimates in the portal
  and PDF (`buildDisplayRows`).
- Optional add-ons from the builder do not print on customer documents yet.
- The customer page's local script budget was already over at main (2509 of
  2491 KB) and is about 2540 KB now. `dashboard-boot-budget` stays red until
  Joe OKs a raise or the comments are trimmed.

## Update 2026-12-15 (Joe's calls of 2026-12-14 evening)

**Done on PR #3480:**
- **Deposit:** only on jobs strictly over $2,000 (`>`), both copies of
  `deposit-rule.js` (bf469f7).
- **O&P and hours:** `buildDisplayRows`, invoice `buildRowItems` and the V2
  document payload spread overhead + profit into the priced lines (whole
  cents, sums exactly); hours print as 1 JOB (ff3e153). This also covers saved
  builder estimates in the portal and PDF.
- **Job Templates paper:** no O&P row (folded into the Subtotal); the
  workmanship warranty line shows no years (82664a5).
- **Paid status:** `invoiceWebhook` marks a Quick Quote paid when its own card
  link is paid, same lead, mode, amount and currency (f14bff9).
- **Sort later** photo phase (d9eb525).
- **Wording:** 9 template names, 31 descriptions (149bc47) and the item names
  and custom-item notes that held banned words (827103d). A test now scans
  every printed template name and item name.
- **Thumbtack backfill price** (30a2e96): `scripts/_thumbtack-backfill-price.js`
  takes the CRM job value, else the primary estimate, else the newest priced
  estimate, and prints "NO PRICE FOUND" otherwise. The Thumbtack lead cost is
  never used as the price. The output holds prices: it goes to Joe directly,
  never into the repo, a PR or the shared AI folder.

**Stopped:** the credit-card-only fee. Stripe's surcharge on Payment Links is a
private preview (US only, API only, preview API version, needs a third-party
surcharge app). Per Joe, no workaround was built. The live note still reads
"Card payments include a 3% card processing fee."

**Update 2026-12-16:** Joe chose to apply for Stripe's surcharge preview. Until
Stripe grants it, the link keeps the 3% fee on every card, and the quote email,
portal note and debit note already say so. Turning on the credit-only fee later
is its own change: the link would use Stripe's automatic surcharge (preview API
version, a surcharge provider app) in place of our own fee line.

**Update 2026-12-17:** Joe decided both PDF questions.
- **Insurance scope PDF:** it stays as built, with its Labor column and O&P
  ladder. It is the adjuster's copy; the homeowner gets the customer copy,
  with O&P spread into the line prices. Its NBD contact email (and the retail
  quote's, in the same file) now reads info@, per Joe's 2026-12-14 rule
  (`tests/estimate-paper-info-email-2026-12-17.test.js`).
- **Builder PDFs on the plain email:** builder estimates go out through Quick
  Quote, which already attaches the PDF. The plain email stays attachment-free,
  as the 2026-10-03 security batch left it.

**Still open:**
- V2 tier bullets still say "Labor warranty: N years (written)" and the Elite
  tier text says "annual courtesy inspection".
- The NBD-0308 bugs (scheduling, stages, notes, portal-link confirm, ZIP
  45011 town) went in on their own branch, merged as #3482 on 2026-12-15.

## Update 2026-12-29: no fee on debit cards

Joe: "Draft no debit fee". This replaces the 2026-12-14 choice above (3% on every card).

- **Why the link changed.** A Stripe Payment Link has one price for every card and
  cannot tell debit from credit. The card link now opens our own page,
  `/pay/quote/<quoteId>/<token>` (`functions/quick-quote-pay.js`), with two buttons:
  debit or prepaid card at the quote price, credit card with the 3% fee.
- **How the card type is held.** Each button makes a one-hour Stripe Checkout page
  that refuses the other card type (`funding_types_blocked`, Stripe API
  `2026-08-26.dahlia`). Stripe's Link wallet skips that check, so it is hidden.
- **One payment.** Picking the other card closes the first Stripe page. A new link
  stops the old one. Links saved before this change are treated as out of date.
- **Paid.** `quick-quote-paid.js` marks the quote paid at the debit price or the
  credit total, whichever was picked, and records the fee as $0.00 on debit.
- **Unchanged.** 3% on credit cards, no link on a Kentucky insurance job, NBD only,
  test mode only while `QUICK_QUOTE_LIVE_LINKS` is unset.

**Before live links are ever turned on:** make a test link, then pay it with
Stripe's test debit card on both buttons and its test credit card on both. The
wrong card type must be refused each time. The unit tests use a stand-in for
Stripe, so only that run proves Stripe's side. Also check what Stripe does with a
card whose type it does not know.

## Update 2026-12-30: the credit card fee is held to what the card costs

Joe: "Draft the cap". The pay page charged a flat 3%. His 2026-11-18 decision
([card fee v1](../projects/CARD-FEE-V1-2026-11-18.md)) caps the fee at the card's
actual cost, so the fee is now the lower of the two. Switched off: flag
`quickQuoteFeeCap`, set on the NBD owner or for everyone.

- **The figure.** `functions/card-cost.js` `costCapCents` works out what the card
  company takes from the whole charge, fee included, rounded down. It is the function
  from draft #3546 in a file of its own; #3546 should require this copy.
- **Why it is worked out from a rate.** Stripe reports a payment's exact cost only
  after it is taken, and the customer has to see the total before that. The rate is
  the private setting `cardFeeConfig/{NBD owner}` (`costPctBps`, `costFixedCents`,
  the same one #3546 reads). Put in the **lowest** rate Stripe charges for a credit
  card, so a dearer card never makes the fee more than its cost.
- **Wording.** The quote note, the PDF, the email, the pay page and the customer page
  say "3% of the payment, or our estimated cost to process the card if that is less" and show the figure.
- **It fails safe.** With the switch on and no rate saved, no link is made. A live
  link is never made while the switch is off, so a flat 3% can't go live. A link made
  before the switch or a rate change stops working if its fee is no longer right.
- **Unchanged.** No fee on debit or prepaid cards, no link on a Kentucky insurance job.

**Invoices and receipts say the same (same day, its own draft).** With the switch on,
the invoice sentence in `card-fee.js` `disclosureLine` gives the capped rule and the
fee line on the invoice and receipt (`receiptFeeLine`) gives the amount alone. NBD's papers
only. `quoteLine` in #3546 still prints 3% and needs the same change there.

**Before it is switched on** (Lincoln's check, same day):

- Save the rate: the lowest percentage and the lowest fixed charge.
- Have the attorney answer the card fee questions for Ohio and Kentucky (AQ12, AQ13),
  whether an estimate made before payment satisfies contract clause PAY-7, and whether
  Quick Quote may charge the fee before a contract with PAY-7 is signed.
- Give Visa and Mastercard the notice they ask for before a first fee (at least 30
  days, per Lincoln; no record that it was given), and ask Stripe which field the fee
  belongs in: this sends it as an ordinary line item.
- Run the test-card steps above, then Apple Pay, Google Pay and a card of unknown type.

## Card links on Ohio jobs over $25,000 (Joe 2026-12-30)

- **The rule.** On an Ohio job over $25,000 a card link carries no more than 10% of the
  price (ORC 4722.04, `paymentLinkPlan` in both copies of `quick-quote-logic.js`). So the
  deposit link works and the full-price links are refused, cash or insurance.
- **An open option counts.** At $24,000 with a $1,000.01 option the job could be over
  $25,000, so its $12,000.00 deposit link is refused too. To make a link, put the option
  in the price or take it off the quote.
- **No clear state, no link.** Over $25,000, a job with no readable state gets no link. The
  same goes for one whose address, state and ZIP disagree about Ohio.
- **Where it holds.** Listing the choices, making a link, sending it, and paying through
  a link made earlier. A Stripe page opened before the change can stay open for an hour.
- **Unchanged.** The printed terms, other states, and every job at $25,000.00 or less.
- **For the attorney.** Whether the card fee counts toward the 10%, and whether an Ohio
  insurance job may take a card payment before work at all. The fee is on top today.

## Payment terms when the address disagrees (Joe 2026-12-30)

- **The gap.** An address that says Ohio beside a state or ZIP that says Kentucky is read as
  Kentucky, so a quote over $25,000 printed a 50% deposit on what may be an Ohio job.
- **Now.** Over $25,000 (tax and open options included), when the address, state and ZIP
  disagree about Ohio, the quote prints no payment terms and no card fee line on the PDF, the
  email or the customer page. The rep sees why in the editor, on the send screen and in Quick
  Proposal. The quote can still be sent. The terms come back once the record is corrected.
- **Unchanged.** A possible Kentucky insurance job keeps "Nothing is due at signing", which is
  inside both states' rules.
- **No state at all** (Joe, same evening): the same rule. No terms print until the address has
  a state or a ZIP, and the rep is told. A state spelled out in full ("Ohio") counts.
- **Not covered: every other paper.** Estimates, Job Templates, the contract, package prices,
  the deal page and deposit invoices all ask `deposit-rule.js`. With a mixed address it gives
  50% over $25,000 and says nothing; with no state it gives 50% and warns the rep.

# Duplicate customers and the NBD-0181 double payment (2026-12-15)

Joe's two CRM fixes, J-022 on the NBD Jobs & Tasks Board. CRM record IDs
only in this note: no names, phones, emails or addresses (the repo is public).

## 1. One duplicate-customer check

**Before.** Since Oct 3 the Thumbtack copy (lead-bridge) compared only the
10-digit phone, and many stored phones are Thumbtack's 669 relay numbers.
Payment backfill needed the same house number and the same first street word,
Thursday checked street plus name and ignored relay numbers, Add Lead checked
in the browser only and still offered "Create anyway", CSV import checked in
the browser only.

**After.** One rule, `functions/customer-match-logic.js`, used by every path:

| Path | Where | What happens |
| --- | --- | --- |
| Thumbtack and the website forms (every bridged collection) | `functions/lead-bridge.js` | attach / review flag / create, logged |
| Thursday calls | `functions/integrations/thursday.js` | attach (route action `attach`) / review flag / create |
| Cal.com bookings | `functions/integrations/calcom.js` | attach / review flag / create |
| Roof Care Plan sign-ups | `functions/care-plan.js` | after its own email / phone lookup |
| Add Lead | `docs/pro/js/lead-dedup.js` via `checkCustomerMatch` | a confident match hides "Create anyway" |
| CSV import | `docs/pro/js/data-import.js` via `checkCustomerMatch` | checked 300 rows at a time, each slice just before it is saved; the server's answer decides (attach skipped, a strong match on two customers skipped, maybe imported flagged); the local check runs only for a slice the server could not answer (updated 2026-12-16; was: whole file checked once, and the local check overrode the server) |
| Payment backfill | `docs/pro/js/payment-backfill.js` via `checkCustomerMatch` | a customer the row match missed is added to the row's choices |

The upcoming Thumbtack backfill should call `findCustomerMatch` /
`attachToExisting` / `recordDecision` from `functions/customer-match.js`.

Matching: normalized street (house number + street name, St/Street, Ave/Avenue
and the other suffixes, punctuation, units and city dropped, one or two letters
of spelling allowed with the same number), phone including alternate numbers,
email (relay and placeholder mailboxes ignored), and full name + ZIP when either
record has no street. A Thumbtack relay number alone never attaches; with the
same first name it does. Two confident matches are held for review, never
guessed.

Decisions: **attach** (one confident match: the new request is noted on the
existing customer, blank contact fields filled, no second record), **review**
(the record is created with `dupReview.status = 'pending'` and shows in Find
duplicates as "Held for review when added"), **create**. Every decision is
written to `dedup_decisions` with IDs and reason codes only (admin SDK; the
rules' default deny keeps it server-only).

Reading of "hold it for review": created and flagged, not hidden. The other
reading (a queue off the board until someone approves it) would hide a real
new customer from the pipeline if nobody looks, so it was not chosen.

Not wired: the referral form (`functions/referrals.js`, where attaching would
change referral rewards) and the unknown-number text convert
(`handlers/inbound-sms-convert.js`, already phone-checked). Joe's call.

**Update 2026-12-17 (Joe's answers of 2026-12-16).**

- *Archived cards never match.* `profileOf` treats `archived === true` like a
  deleted or merged-away card, and `MATCH_FIELDS` selects `archived`, so the
  production query can see the flag. A returning customer whose only match is an
  archived card gets a fresh card (the archived one is left alone); when a live
  card and an archived card both match, the live card wins. The same holds for
  Add Lead (no "An existing customer" row for an archived customer), CSV import
  (a row that matches only an archived customer is imported as a new lead),
  Cal.com, Thursday's create path and Care Plan sign-ups, because they all call
  this one rule. Two lookups that run BEFORE the shared check skip an archived
  card as well: Cal.com's first lookup of the rep's leads by the attendee's email
  or phone (`matchExistingLead`, which skips an archived card only: a
  soft-deleted card is matched exactly as it was before) and Care
  Plan's own email / phone lookup (`liveFirst`). One exception keeps a money
  guard whole: an archived card that holds an active or past-due Care Plan
  membership is still handed back to the sign-up (`archivedMemberCard`), so
  `already_member` (409) fires and a customer whose card was archived cannot
  subscribe twice, whether or not a live card exists for them as well (its
  residual is open question 2 below). Calls, texts, the call-center ingest
  and the Twilio line were left alone on purpose (open question 1 below).
  `scripts/dedup-report.js` no longer lists archived cards (it reads the same
  profile). The CSV importer also counts an archived card's Customer # as taken
  (`window._archivedLeads`), so the new lead imported for an archived customer
  gets a fresh number instead of sharing the archived card's (two cards with one
  number make that customer's referral link ambiguous).
- *A different street address is kept in the note.* A matched returning customer
  still attaches to their card, and when the request's address is not the
  card's, the repeat-request block gets a `Property: <address>` line directly
  under its header. The comparison reads the street (house number and street
  name), what follows the street (a direction, so `Main St E` and `Main St W`
  are two properties, and the suffix of a street whose name holds a suffix word,
  so `Fox Run Dr` and `Fox Run Ct` are two), the unit (`Apt 2`, `#2`, `Unit 2`
  are one) and the city wherever they sit in the text, with or without commas.
  Case, spacing, punctuation, Street/St, East/E, a missing city, state or ZIP,
  a direction written after the street that one side leaves off (`Main St E` /
  `Main St`), the suffix of a street whose name holds a suffix word that one
  side leaves off (`Fox Run Dr` / `Fox Run`), and a unit the request leaves off
  are not a difference; another house number, street, direction, suffix, unit,
  city, ZIP or two-letter state (when both sides name one: Franklin, OH against
  Franklin, KY) is, and so is a unit the request names that the card does not
  have. An address with no house number (`Rural Route 2 Box 15, Walton, KY`,
  `Highway 42`, `PO Box 15`, a unit written first) is kept the same way when the
  card has an address; only the bridge's stand-in (a bare ZIP, or a city and
  state, when no address was typed) adds nothing. If Joe wants rural addresses
  left out, it is one condition in `attachPatch` (`isAddress`). A card with no
  address is filled in instead (no Property line). Known limits, each left as it
  is on purpose (the data-loss direction, rare):
  a town that is another town plus a leading word (West Chester / Chester) with
  no ZIP on either side reads as one property, the same looseness that lets Mt
  Healthy and Mount Healthy read as one, and a ZIP on both sides still separates
  them; a hyphenated house-number range (`123-125 Main St`) in two towns with no
  ZIP on either side reads as one property (no Property line), because the range
  puts both numbers into the address words and the town test never lines up,
  while another house number or a ZIP on both sides still separates them; a card
  with no address is filled in only from a street with a house number (the rule
  from before this change), so a rural address on a blank card is neither filled
  in nor noted; a house number spelled out (`One Main Street`) reads as no house
  number at all, so it adds no line; a hyphenated unit (`Apt 2-A` against `Apt 2-B`)
  reads as one unit because the hyphen becomes a space and the letter is lost, so two
  units of one building read as the same property (`2A` against `2B` is told apart).
  The five are pinned as `KNOWN LIMIT` tests.
  The other way round, an address with no house number written two ways (`RR 2
  Box 15` and `Rural Route 2 Box 15`, or `Apt 3, 123 Main St` against `123 Main
  St Apt 3`) gets one Property line too many, which beats a lost address. So
  does a suffix or a leading direction that one side leaves off a plain street
  (`123 Russell St` / `123 Russell`, `1912 N Russell Ave` / `1912 Russell Ave`,
  `1 Main St W` / `1 W Main St`), because it changes the street key; those
  rows are pinned in the section 2 table as a Property line. Tests:
  `tests/customer-match-archived-property-2026-12-17.test.js`.
- *Open questions for Joe (policy, no code change; each goes to the PR body).*
  1. *Calls and texts still read archived cards.* Answer (a) is about web
     requests, so Thursday calls, inbound texts, the call-center ingest and the
     Twilio line were left alone. But a returning customer whose card was
     archived now has an archived card AND a fresh live card on the same phone,
     and these paths ignore `archived`. Calls (`thursday-logic.js` `matchLeads`, fields in `thursday.js`
     `LEAD_MATCH_FIELDS`): both cards are strong matches on the phone, two
     strong matches are downgraded to "possible", so the route is
     `possible_match` and no task is made; every later call from that customer is
     held for a person, where with a live card alone it attaches by itself.
     Texts (`inbound-sms-route-logic.js` `pickLeadForInbound`, called from
     `sms-functions.js` `incomingSMS`): the card with the newest outbound text
     wins, which is the archived card (it was texted, the fresh card was not yet),
     so the customer's reply is filed on the hidden card until a text has gone
     out from the fresh one. Nothing is lost, but it is the "reply goes to a card
     nobody sees" failure answer (a) removes for web requests. Not worse than
     main (there the whole request was hidden). To make calls and texts follow
     (a): add `archived` to `LEAD_MATCH_FIELDS` and treat `archived === true` like
     deleted in `isDeletedLead`, and in `incomingSMS` drop archived candidates
     when a non-archived one exists; one test each. Two more phone readers
     ignore `archived` the same way. The call-center ingest (Cube ACR
     recordings: `call-center-logic.js` `buildPhoneIndex` and `proxyNumbers`,
     `call-center.js` `refileNumber`) skips only deleted cards, and it treats a
     number on 3 or more cards (`PROXY_MIN_LEADS`) as a proxy that identifies
     nobody. Archived cards count toward that 3 and every archive-and-return adds
     one on the same phone, so once a customer's phone is on three cards their
     recordings and texts are no longer matched to them or re-filed. And
     `twilio-line.js` `leadCandidates` looks leads up by phone with no archived
     filter (`twilio-line-logic.js` `nbdLeads` drops only deleted and test
     cards). To make them follow (a) it is the same one-line change in each place
     (skip `archived === true` where `deleted === true` is skipped). Three more
     readers are archived-blind too, all low impact (best effort, manual, or
     switched off), and none is a regression against a customer who has a live
     card only. (i) The tenant text line (`tenant-text-sender-fns.js`
     `tenantSmsInbound`, behind `TENANT_TEXT_SENDERS_ENABLED`, registered dark,
     and never NBD's own number) reads up to 10 leads on the phone and takes the
     first of this company's with no ordering and no archived or deleted filter,
     so a customer's text to a company's own text line, with its note and
     `lastContactedAt`, can land on the archived card. (ii) The admin "convert
     unmatched text" lookup (`handlers/inbound-sms-convert.js`, the path the "Not
     wired" paragraph above calls already phone-checked: that check is
     archived-blind) takes `limit(1)` by phone with no archived or deleted filter,
     so it can graft the draft onto the archived card. (iii) Away mode's
     "While you were away" note (`away-mode.js` `fileHandBackTimeline` and
     `away-handback-settle.js` `leadIdFor`, behind `AWAY_MODE_ENABLED`) skips
     deleted cards only and files nothing when a phone is on more than one
     non-deleted card, so with an archived card and a fresh card on one phone the
     note is filed nowhere. Same one-line remedy where the card is picked: skip
     `archived === true` (in (iii) next to the `deleted !== true` test; in (i) and
     (ii) as a new filter, since no `deleted` filter exists there today). These
     three were read against the code, not run.
  2. *Care Plan's one-membership guard, a different email AND phone.* **Answered
     2026-12-20 ("Yes, also match name and street"): closed, see the update below.**
     The text that follows is the question as it was asked. An active
     or past-due member whose card was archived, who signs up again with a new
     email and a new phone (only the name and address match), is no longer
     attached to the archived card (the shared check skips it), so a second
     pending plan and a second Stripe Checkout session are created. On main the
     shared check attached the sign-up to the archived card and the guard
     returned 409 `already_member`. The repair (`archivedMemberCard`) covers a
     sign-up that matches the archived card by email or by phone, which is the
     usual double sign-up. Who is affected: archived members only, signing up
     again with fully new contact data. To close it: after the shared check says
     "create", look at archived cards with a name plus street (or name plus ZIP)
     match, and if one holds a member plan hand it back; that needs an
     archived-aware match helper.

**Update 2026-12-20 (Joe's answer to open question 2: "Yes, also match name and
street"; corrected and extended 2026-12-23).** A Care Plan member whose card is
archived (or has a second card beside it, or was merged away) and who signs up
again with a new email AND a new phone now lands on their own plan:
`already_member` (409), no second pending plan, no second Stripe Checkout session.

**Corrected 2026-12-23 (adversarial review of the first build).** The first
version of this section said the name was matched "in any case, ignoring Jr/Sr" and
that every limit was "no match, never a wrong match". Both were false: the lookup
asked Firestore for four spellings of the typed last name and gave up at 40 cards,
so McDonald/Mcdonald, DeLuca/Deluca, Muñoz/Munoz, Doe/Doe Jr, a trailing space or a
common surname missed the member; the street rule dropped the unit, a direction or
suffix after the street and the city, so a different person could be refused; and
counting every card at the name and street meant a live fresh card, a spouse, an
archived duplicate or a merged-away duplicate still ended in a second plan. The
text below is what the code does now.

**Second review, 2026-12-23 (read the paragraphs below with these four changes).**
(1) Two or more member cards at the name and street no longer mean "not sure": the
first one found is handed back and the sign-up answers 409. Before, a member who
already had two plans (the state the original bug left: the second plan on a fresh
card that was then archived or merged into the original) got a THIRD pending plan
and a third Checkout session; two plans are stronger evidence of a member than one,
and the answer is the same whichever card is picked. The 20-card cap stays. (2) Two
equal ZIPs (one on each side) settle the city: Loveland / Symmes Township and
Cincinnati / Blue Ash are the same house when the ZIP agrees. A ZIP on one side only,
or two different ZIPs, leave the city veto and the ZIP conflict as they were; the
unit, the direction / suffix and the state are still compared. (3) The hand-back
writes the `dedup_decisions` row (decision `attach`, the card's id, reason codes
`first-name`, `last-name`, `street`, `member-plan`, no personal data) that the shared
check used to write when it attached such a sign-up to a live member card, so the
audit log does not lose those entries; an archived or merged-away card, which the
shared check never attached, now gets a row too. (4) Two recall gaps are left on
purpose and need Joe's word, because loosening either one makes a wrong 409 possible:
**(e)** a sign-up with the last name left blank (the form does not require it) is no
match, although the same first name, street and ZIP would be one on a live card;
**(f)** the first name must be equal, so Pat / Patricia is no match, although the
shared rule accepts a 3+ letter prefix. Both stay pinned as "no match" in the suite.

**Joe, 2026-12-25 ("Go with all your recommended answers"): keep it as built.** (e) a blank last
name and (f) a first name that only starts the same (Pat / Patricia) stay "no match"; a Jr or Sr on
ONE side only still reads as the same member (a Jr against a Sr is refused); the lookup still hands
back a LIVE card when it is the only member at that name and street. The Care Plan gap the
review found in the merge itself (a merge left the plan on the trashed duplicate, so the kept
customer's page showed no membership) is being closed in the merge work, not here: see the
"Round 7c: the Care Plan follows a merge" section of
[the merge-keeps-paths note](../../audit/MERGE-KEEPS-DOCUMENT-PATHS-2026-12-17.md).

- *Where a returning member is matched, in order* (`findOrCreateLead` in
  `functions/care-plan.js`): (1) email, then phone, each a query on this company's
  cards; a card that holds a membership is handed back (an archived one first, then a
  live one); (2) the company's cards are read ONCE (`loadTenantLeads`, the read the
  shared duplicate check already makes, handed on to it so there is no second read) and
  the name + street rule runs over that list (`memberCardByNameStreet`); (3) the first
  live card found by email or phone; (4) the shared duplicate check
  (`customer-match.js`), which never matches an archived card; (5) a fresh card, as
  the 2026-12-16 answer says. Step (2) comes before (3) and (4) on purpose: the
  live fresh card the 2026-12-16 rule makes, or a spouse's card, would otherwise take
  the sign-up and start the second plan.
- *The rule* (`sameNameAndStreet` in `care-plan-logic.js`). Names and street go
  through the shared rule's own normalizers (`nameOf`, `parseStreet`, `streetMatch`,
  `zipOf`, `placeOf`), so case, accents (Muñoz / Munoz), an apostrophe (O'Brien /
  OBrien), spacing, a trailing space and a Jr / Sr on ONE side do not matter, and
  there is no query key to miss. It is stricter than that rule on purpose, because a
  wrong match refuses a purchase: first and last name both in full (a one-letter
  first or last name is not enough), the street exactly (a near spelling is not
  accepted), two ZIPs that differ rule it out, and after the street the unit (Apt 2,
  #2 and Unit 2 are one unit), a direction or suffix after the street (Main St E /
  Main St W, Fox Run Dr / Fox Run Ct), the city and the state must agree when BOTH
  sides give them (one side leaving a part off is the same house). A Jr on one side
  and a Sr on the other (or II and III) are two people at one house: no match. A Jr or
  Sr on only one side is one person, as the shared normalizer reads it (decided and
  pinned in the suite).
- *Reading the company's cards.* `loadTenantLeads` has no limit: it reads every card of
  the company (`companyId`, plus the older cards that carry only the owner's `userId`),
  archived and merged-away ones included, so there is no per-name query and no bound to
  fill. If that read fails, the member lookup is skipped and the shared check retries
  the read itself and fails open to "create", which is the behaviour before this
  change. The one new cost: a sign-up that a live card WITHOUT a plan answers by email
  or phone now reads the company's cards once (before, only a sign-up nothing matched
  did). A live card that already holds the membership still answers without the read.
- *Settled by the plans, not by counting cards.* Of the cards that share the name and
  street, the ones that hold an active or past-due plan (this company's plan,
  `memberPlanFor`) are counted. Exactly ONE member card is handed back, whatever else
  sits beside it (a live fresh card, a spouse with the same last name, an archived
  duplicate with no plan, two live duplicates), and the sign-up answers 409
  `already_member`; with two or more member cards the first found is handed back
  (second review, above). Zero member cards, more than 20 cards at the name and
  street, a name alone, another street, unit, direction, suffix or city, another
  company's card: no match, and the sign-up behaves exactly as it did. The card is only
  handed back to be read: the one write is the decision-log row, so an archived card
  stays archived and its plan untouched. A lookup that throws (the cards, a plan, the trail) fails open
  to today's behaviour. The log line `carePlan.member_by_name_street` carries IDs only.
- *A duplicate merged away.* A merge trashes the duplicate (`deleted`, `mergedInto`)
  and leaves its Care Plan on it (`careplans` is not in `REPOINT_COLLECTIONS`). Such a
  card counts as a candidate only when the server's own trail agrees (`customer_merges`,
  admin-only, read through `path-owner.js` `mergedInto`); the `mergedInto` field on
  its own is not believed, because a rep can write it (Joe, round 7). A trail that
  cannot be read counts as no. A card that is merely trashed (`deleted` with no merge)
  is still not a candidate, as the 2026-12-16 answer has it.
- *Known limits, left on purpose.* (a) "Smith-Jones" and "Smith Jones" are not read as
  one name (`nameOf` reads a spaced name by its last word); changing the shared
  normalizer would change every duplicate check. (b) A typo in the name or street is
  not found. (c) First names are compared by their first word, so "Mary Ann" and
  "Mary Beth" with one last name at one street read as one person: the one wrong match
  left (it needs a shared first word, last name and street at once). (d) After a merge
  the Care Plan stays on the trashed duplicate, not on the kept customer: the sign-up
  is stopped correctly, but the kept customer's page does not show the membership. That
  is a separate gap in the merge, not changed here.
- Tests: `tests/care-plan-archived-name-street-2026-12-20.test.js` (the scenario for
  active and past-due, every spelling above through the real checkout, the live fresh
  card, the spouse, the archived duplicate, two and three member cards, the merged-away
  card with and without the trail, unit / direction / suffix / city / ZIP, Sr / Jr, one
  read of the company, the decision-log row, fail-open). Written first: 43 of its checks
  failed on the first build, and 12 on the second review's new checks before the fix.
  Eighteen mutations of the lookup (order, each place comparison, Sr / Jr, one-letter
  name, trail proof, member count, cap, single read, fail-open, scope) are each caught,
  and so are six of the second review's (the ZIP settling the city on one ZIP only or
  ahead of the unit, direction and state; the old member count; the row dropped or
  carrying the address; the cap).

## 2. Job names on job cards

`docs/pro/js/crm-pipeline.js`: when a customer has more than one job, each
card shows its job name under the customer name (`.kc-job`), so one customer
with two jobs does not read as two customers.

## 3. Merge in Find duplicates

`mergeCustomers` (`functions/customer-merge.js`), owner only, dry run by
default. "Keep this one" on a record asks the server what would move, shows the
counts, and merges only after a yes. The other record's jobs become jobs of
their own on the kept record (`m_<otherId>_<jobId>`), its subcollection docs
are copied, its invoices, estimates, photos and other linked docs are
re-pointed (only this company's), blank contact fields are filled (a second
phone becomes altPhone), and it goes to Deleted leads with `mergedInto`.
Nothing is deleted. Each merge is logged to `customer_merges`.

## 4. CSV CRM ID

Already on main: the pipeline "Export CSV" has "Customer #" and "CRM ID"
columns since #3472 (`docs/pro/js/leads-csv-export.js`).

## 5. The 404

No code builds `/pro/dashboard/customer/<id>`; the customer page is
`/pro/customer?id=<id>`. `firebase.json` now 301-redirects
`/pro/dashboard/customer/:id` and `/pro/customer/:id` there.

## 6. NBD-0181

One payment intent was counted on two invoices. The Stripe ledger now checks
every live invoice of the company before booking a payment
(`stripe-ledger-logic.js findCreditedInvoice`), and the invoice webhook skips a
payment already on another invoice. `removeDuplicateStripeEntry` and the
owner-only "⧉ Remove duplicate" button take ONE duplicate CRM copy off without
calling Stripe (a negative entry marked `duplicateOf`, never a delete).

## Commands for Joe or JFK (prod credentials)

```bash
gcloud auth application-default login
# Duplicate report, read-only (never writes):
node scripts/dedup-report.js
node scripts/dedup-report.js --possible
# NBD-0181, dry run first; leaves the $450 check alone, never calls Stripe:
node scripts/fix-duplicate-stripe-entry-nbd-0181.js
# Only after Joe has seen the dry run and said yes:
node scripts/fix-duplicate-stripe-entry-nbd-0181.js --apply
```

Tests: `tests/customer-dedup-2026-12-15.test.js`,
`tests/stripe-duplicate-payment-2026-12-15.test.js`.

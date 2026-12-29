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
  and the Twilio line were first left alone on purpose; Joe then chose to skip
  hidden cards there too (open question 1 below, resolved 2026-12-20).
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
- *Open questions for Joe (policy; each goes to the PR body). Question 1 is resolved (2026-12-20); question 2 is still open.*
  1. *Calls and texts still read archived cards. RESOLVED 2026-12-20: Joe chose
     to skip hidden cards everywhere ("Yes, skip hidden cards everywhere").*
     Answer (a) was about web requests, so the phone readers were left alone, and
     a returning customer whose card was archived then had an archived card AND a
     fresh live card on one phone: two strong matches for a call (held for a
     person, no task), the reply to a text filed on the hidden card (it had the
     newest outbound text), and, with three cards on one phone, the call-center
     ingest treating the number as a proxy that identifies nobody. Every reader
     that looks a customer up by phone and already skipped `deleted === true` now
     skips `archived === true` in the same place, so a returning customer's
     calls, texts and recordings reach the live card. Skipping a hidden card never
     drops a message or a recording: an archived-only customer takes each
     reader's existing no-match path, the same as a number that has no card.
     Readers changed, and what an archived-only customer gets now:
     - *Thursday call matching* (`thursday-logic.js` `matchLeads`, via a new
       `isHiddenLead`; `archived` added to `LEAD_MATCH_FIELDS` in `thursday.js`,
       the production `select()`, because without it the flag reads undefined and
       every rule silently does nothing). Archived-only: no match, so the
       route is the one for a number with no card (a customer-type caller gets a
       new card and task through the shared check, which already skipped archived).
       Not in the PR body, found while checking: the live caller greeting
       (`thursdayCallerLookup` / `buildLookupResponse`, same helper), which read
       two cards on one phone as an unknown caller; archived-only gets the plain
       greeting and the call is still taken.
     - *Inbound texts* (`sms-functions.js` `incomingSMS`, with the pure rule in
       `inbound-sms-route-logic.js` `pickLeadForInbound`). An archived card stays
       a CANDIDATE and is skipped only as the card a reply is filed on. The first
       build dropped archived cards before the routing, which a review caught: the
       shared number serves every company, and the cross-company reply-hijack guard
       (audit 2026-08-02 HIGH-5; the company that texted first owns the reply) must
       still see a hidden card, because it carries that company's thread. With the
       card gone, a second company's live card was the only candidate and took the
       first company's reply, its AI draft and its rep push. Now the routing runs
       over every card exactly as before, and when it lands on a hidden card the
       reply goes to the newest-worked LIVE card of the same company (the usual
       returning customer: the fresh card). A company whose only cards on the
       phone are hidden sends the reply to the unmatched-texts inbox, flagged as a
       cross-company case when another company holds the number, never to the
       other company's card. Archived-only (one company): a row in the unmatched-
       texts inbox with the body; no note on the hidden card, no AI draft. With no
       archived card on the phone the result is identical to before. STOP and
       START return earlier and still flag every card on the phone.
     - *Call-center ingest* (`call-center-logic.js` `buildPhoneIndex` and
       `proxyNumbers`, `call-center.js` `refileNumber`). Archived cards no longer
       count toward the 3-card proxy rule. Archived-only: the recording is still
       copied and stored, with no lead and a contact, insurance or unknown bucket
       in place of customer. The phone-text backup importer (`text-inbox.js`)
       reads the same index and follows.
     - *"Looks like X" suggestions* (`call-center-logic.js` `suggestLeadForCall`,
       and the sweep's lead loader in `call-center.js` now carries `archived`).
       Not in the PR body. Archived-only: the call is listed with no suggestion.
       This matcher has a second caller that must NOT skip hidden cards: visit
       capture (`visit-capture-logic.js` `rankSuggestions`) runs it over every
       customer as its do-not-record check, and a do-not-record customer whose
       card was archived is still do-not-record, so naming them in a recording
       must still purge it. The first build skipped archived inside the shared
       matcher and silently turned that purge off (a review caught it); the
       matcher now takes `{ includeArchived: true }` and visit capture passes it.
       Visit capture's own chips (the second caller) are a separate entry,
       resolved the same day: see "Visit capture chips" below.
     - *Visit capture chips* (`functions/visit-capture-logic.js` `rankSuggestions`;
       on the phone `visit-recorder-logic.js` `suggest`, `mergeChips` and the new
       `hiddenIdsOf`, and `visit-recorder-ui.js`). RESOLVED 2026-12-20, Joe: "Skip
       hidden customers in the chips." This was the open item above (the first
       build left the chips alone, and the note said it was not part of Joe's
       decision). The tap-to-pick chips for a recorded visit, by the calendar, by
       the name said and by GPS, now skip `archived === true` wherever they skip
       `deleted === true`, so only live customers are offered, and an archived
       card no longer makes a live same-name card ambiguous. The name matcher and
       the GPS rule also serve the do-not-record check, so `rankSuggestions` runs
       each of them twice with an explicit split: the do-not-record pass over
       every card that is not deleted (`{ includeArchived: true }`, archived
       included, exactly as before) and the chip pass over the live cards only.
       An archived do-not-record customer named in a recording (by the spoken
       name or the notes' caller facts) or found by GPS still sets `dnrMatch` and
       the recording is still purged; those pins are kept and a GPS one added.
       What a person sees now: a visit whose only matching customer is archived
       gets no chip, and "Who was this?" says "No likely match. Search for the
       customer, or save it unattached." with Search customer and Save unattached
       as ever (the recording is kept, transcribed, noted and ready: nothing is
       purged or lost; customer search lists live cards only, as before). An
       archived card plus a fresh live card with one name: the live card is THE
       chip (before: two matches, no chip at all); the same for a booking matched
       by name, and for GPS, where an archived neighbour inside the radius no
       longer blocks the one live card. Two live same-name cards still give no
       chip. A chip the server stored before the customer was archived (or before
       this shipped) is dropped on the phone from `window._archivedLeads`, and the
       Unfiled visits list's "Looks like X" line skips it too. Non-archived
       results are unchanged (compared case by case with the old output).
       Cache numbers: the launcher's `V` 3 to 4 (it versions the recorder, its
       screens and the Today row) and the launcher itself `?v=9` to `?v=10` on
       dashboard.html and customer.html (+1 byte on dashboard.html).
       Left alone on purpose: the Whisper vocabulary hint (`vocabularyFor`, the
       eight most recently touched customers; nobody is offered), attaching
       (`attachVisitCapture` / `doFinalize` take a customer a person chose by id,
       and a visit already filed on a card archived since must stay re-attachable
       and retractable), and the Calls screen's "Looks like X" (it already skips
       archived). One thing for Joe, unchanged by this work: a same-name pair
       where only the ARCHIVED card is do-not-record and the fresh live card has
       no flag is two matches for the purge, so the recording is kept (as
       before), and the live card is now the chip; the same goes for a live
       do-not-record card with an archived same-name twin. Either the flag could
       carry onto the fresh card or the purge could treat a do-not-record twin as
       a match; pinned as `KNOWN LIMIT` in
       `tests/archived-hidden-readers-visit-chips-2026-12-20.test.js`.
     - *The NBD Twilio line* (`twilio-line.js` `routeOf`), for both the text
       webhook and the missed-call callback. Archived-only text: an
       unmatched-texts row (`tw_` plus the message sid), an Agent inbox item, the
       bell and a comm-log row with no lead; archived-only missed call: an Agent
       inbox item and a Call Center row with no lead. The filter lives in `routeOf`
       only, on purpose: `nbdLeads` still returns archived cards, so a STOP still
       flags every card on the phone (a restored card comes back flagged) and the
       other-tenant check still counts an archived NBD card as NBD's (otherwise a
       text from a number held by an archived NBD card and another tenant's live
       card would be dropped with its body filed nowhere).
     - *Tenant text line* (`tenant-text-sender-fns.js` `handleTenantInbound`,
       behind `TENANT_TEXT_SENDERS_ENABLED`). The first non-archived card is
       taken. Archived-only: the text is logged with no lead and nothing is
       written on the hidden card; there is no unmatched inbox on this line, so
       it is the same as a phone with no card. A STOP still flags the archived
       card (that fan-out moved out of the "a card was found" branch for this).
     - *Convert unmatched text* (`handlers/inbound-sms-convert.js`, now reads up
       to 10 cards and takes the first non-archived). Archived-only: no dedup, so
       a new card is made from the text and the inbox row is cleared.
     - *Away mode's hand-back note* (`away-mode.js` `fileHandBackTimeline`,
       `away-handback-settle.js` `leadIdFor`, behind `AWAY_MODE_ENABLED`).
       Archived-only: no note is filed (the existing "not exactly one card"
       skip); the hand-back itself is untouched. A note filed on a card before it
       was archived is no longer found by the settle step.
     Looked at and left as they were, because they must still see archived
     cards or address a card by id: the STOP/START opt-out fan-out
     (`sms-consent-declined.js` `leadsForNumber`, `sms-optout.js`
     `copyStopToTenantLists`, and the Twilio line's own fan-out above), the card
     merge (`customer-merge*`), restore and unarchive, the Archived list and its
     filters, the owner's dedup tools, `promise-channel-logic.js`,
     `call-brief.js`, `phone-text-check.js`, the per-card `deleted` checks in
     `call-center.js` that act on a card by id, `agent-mcp*.js`, Care Plan's
     `archivedMemberCard` money guard, visit capture's do-not-record purge
     (above), and `contact-labels.js` `captureOff` (it already ignored
     archived cards when deciding that a number "became a customer"). One more reader was left alone on
     purpose and is a separate decision for Joe: the Stripe ledger's payer match
     (`stripe-ledger-logic.js` `buildLeadIndex` / `matchLead`) skips deleted
     cards only, and it honours a card named by id, so dropping archived cards
     there could break that hint and it moves money. Limits: the phone lookups
     read a bounded number of cards per number (5 for the caller greeting, 10 for
     texts and convert), so a number with more archived cards than that could
     crowd out the live one (not expected); the tenant text line, convert and
     away mode were tested against in-memory fakes and not run in production.
     Tests: `tests/archived-hidden-readers-calls-2026-12-20.test.js` and
     `tests/archived-hidden-readers-texts-2026-12-20.test.js`, one pin per reader
     (live wins over archived on one phone; archived-only falls to the no-match
     path), each checked by undoing its fix and watching it go red. The two
     review repairs are pinned too: the two-company cases for `incomingSMS` and
     `pickLeadForInbound` (section B2 of the texts suite: the hidden card's company
     keeps the reply, the other company's live card never takes it, the same
     company's live card does) and, in
     `tests/visit-capture-pipeline-2026-10-13.test.js`, an archived do-not-record
     customer named in a recording (the ranking, and the whole pipeline: the audio
     and transcript are purged). The visit chips (2026-12-20) are pinned in
     `tests/archived-hidden-readers-visit-chips-2026-12-20.test.js` (the server's
     chips by name, calendar and GPS in three shapes each; the do-not-record
     purge in both directions; 23 old-output cases for non-archived behaviour;
     the phone's chips), in `tests/visit-capture-pipeline-2026-10-13.test.js`
     (the archived-only visit end to end, the returning-customer pair, two live
     twins; the old pin "an archived, named customer is still a chip" is FLIPPED
     there on purpose) and in `tests/visit-recorder-ui-2026-10-15.test.js` (the
     "Who was this?" sheet and the Unfiled visits line). Each was checked by
     undoing its fix and watching it go red.
  2. *Care Plan's one-membership guard, a different email AND phone.* An active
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

# Session 2026-12-09 — Catch up my numbers: kind of work, paid by, change orders, not a win

## Update 2026-12-10 (round 5) — the year in the install-date message, "all 3 jobs are gone", and the Lost queue after Undo

A recheck of round 4 found three small gaps. Nothing was written wrong in any of them; two were messages, one was a missing check. The suite now has 32 sections and 520 checks.

**Fixes (each one has a check that failed first):**

- **The install-date message names the year when it differs.** If the saved date is from another year than the date you typed, the message now says so: "This job now has a start of Nov 20, 2026, after that finish. Nothing changed." Before, it said "Nov 20" while the finish on screen said Nov 25, which looked wrong. When both dates are in the same year the message is the same as before ("a start of Nov 20").
- **Undo of a lost reason when every job is gone counts them.** For "Same reason for all" on 3 jobs that are all deleted, Undo now says "Can't undo "Lost: Price on all (3)": all 3 jobs are gone, or you no longer have access to them. Removed from the Undo list." A one-job entry still says "the job is gone".
- **A new check for a surviving mutant:** after Undo with one job deleted, that job is not put back in the Lost queue. The progress line reads "1 of 3 losses have a reason", and answering the cards in turn asks X1, then X3, then none. Before, a version of the code that put the deleted job back passed every check.

No `?v=` changed: `catchup.js` is already past its `origin/main` version on this branch.

## Update 2026-12-10 (round 4) — Undo of a lost reason on a job that is gone, and the install-date message

A recheck of round 3 found two more gaps. The suite now has 30 sections and 511 checks.

**Fixes (each one has a check that failed first):**

- **Undo of a lost reason skips a job that is gone.** A lost reason saved on the Lost tab (one job, or "Same reason for all") could never be undone once one of its jobs was deleted for good: every tap said "Could not undo: permission-denied" and every entry under it was stuck. Now Undo skips a job that is gone and puts the reason back on the rest. The entry leaves the list. The message says how many jobs went back and how many are gone, for example "Undid "Lost: Price on all (3)" on 2 jobs. 1 job is gone, or you no longer have access to it." If every job is gone it says "Can't undo …: the job is gone, or you no longer have access to it. Removed from the Undo list." (Round 5: with more than one job it now says "all N jobs are gone", see above.) A dropped signal still keeps the entry for another try.
- **Install dates name the date that breaks the order.** If the same job's Catch-up card was used in another tab or on a second phone and saved a start after this card was drawn, and you type only a finish before it, Save now says "This job now has a start of Nov 20, after that finish. Nothing changed." (and the mirror: "This job now has a finish of Nov 5, before that start."). Before, it said "Start can't be after finish" while the Start box was empty. Nothing is written and what you typed stays. Two dates typed out of order still say "Start can't be after finish".
- **A new check for a surviving mutant:** a typed finish wins over the finish the card showed when the order is checked (the mirror of the start check).

No `?v=` changed: `catchup.js` is already past its `origin/main` version on this branch.

## Update 2026-12-10 (round 3) — Undo of a job that is gone, and install dates out of order

A recheck found that the round 2 fix for a deleted job only worked in the test. Production's rules answer a read or a write of a deleted job with "permission-denied", not "not-found" (measured on the emulator). The suite now has 28 sections and 492 checks.

**Fixes (each one has a check that failed first):**

- **Undo of a job that is gone leaves the list.** For an answer, a change order, a source or a Not a win, if the job can't be read any more (deleted, or you lost access), Undo writes nothing and says "Can't undo …: the job is gone, or you no longer have access to it. Removed from the Undo list." Earlier entries can then be undone. A dropped signal still keeps the entry for another try. The test's fake Firestore now answers a missing job the way production does.
- **Install dates check the order again.** If the same job's Catch-up card was used in another tab or on a second phone and saved a start after this card was drawn, and you type only a finish before it, Save writes nothing. Before, it saved a finish before the start. (Round 4: the message now names that start, see above. Only the Catch-up card writes install dates.)
- **A third check now carries "[owner to confirm]".** "Undo of Sold by puts back a name saved elsewhere before the tap" also depends on today's answer to the Sold by question below. If you say "don't ask a name-only job", exactly the three "[owner to confirm]" checks change, nothing else.

No `?v=` changed: `catchup.js` is already past its `origin/main` version on this branch.

## Update 2026-12-10 (round 2) — install dates and reviews re-read the job, and a deleted job's Undo

A third review found that install dates and the two review answers still wrote over a value saved elsewhere, and their Undo then wiped it. The note below ("Undo of an optional answer keeps a change made elsewhere") was only half true for those three: Undo kept an edit made after the tap, but not one made between drawing the card and the tap. The suite now has 26 sections and 427 checks.

**Fixes (each one has a check that failed first):**

- **Install dates re-read the job first.** If both dates were saved elsewhere, Save writes nothing and says "This job already has install dates. Nothing changed." If a date the card did not show was saved since, Save writes nothing, says "The install dates were changed on the job since. Nothing changed." and redraws the card with the saved date. A date the card showed can still be changed by the owner, and Undo puts it back.
- **Review asked and Review received re-read the job first.** If the job already says so, the tap writes nothing and says "This job already says a review was asked. Nothing changed." (or "This job already has a review.").
- **Undo of an answer on a deleted job no longer sticks.** For an optional answer, a change order or a source answer, Undo of a job deleted elsewhere writes nothing, leaves the Undo list and says "Can't undo …: the job was deleted." (Corrected in round 3: that only worked in the test; the message is now "the job is gone, or you no longer have access to it.") Earlier entries can then be undone. Other failures still keep the entry for another try.
- **New checks for five mutants that survived:** Undo when only the first of two fields was changed elsewhere, Sold by Undo putting back a name-only seller saved before the tap, and Undo of an answer, a change order or a source on a job no longer in the loaded list (archived elsewhere).

The Sold by question for Jo below is still open; this round did not change that behaviour. No `?v=` changed: `catchup.js` is already past its `origin/main` version on this branch.

## Update 2026-12-10 (last) — a second mutation run, four more fixes

A second mutation run (54 small breaks) and a review found more gaps. The suite now has 25 sections and 391 checks. Every break from that run fails it except two that change nothing you can see (below).

**Fixes (each one has a check that failed first):**

- **Kind of work and Sold by re-read the job first**, as Paid by and Source already did. If the job got a kind of work or a seller somewhere else since the card was drawn, the tap writes nothing and says "This job already has a kind of work. Nothing changed." (or "…says who sold it.").
- **Undo of an optional answer keeps a change made elsewhere.** Kind of work, Paid by, Sold by, install dates and the two review answers now record what they wrote. Undo reads the job again and writes only if those fields still hold it. If not, it writes nothing, leaves the Undo list and says "Can't undo …: it was changed on the job since." Before, Paid by Undo could wipe a job type set on the job page. Entries saved before this change undo as before.
- **Source Undo never writes back a blank answer.** An earlier answer of only spaces goes back as no answer (null). The rule refuses a blank key, so before, the entry would have stuck at the top of the Undo list.
- **Not a win Undo after a lost reply.** If the restore was saved but the phone lost the reply, the next tap now sees the job already back and says "Undone". Before, it said the job was changed since and the screen stayed on Lost until a reload.

**The test's fake Firestore now refuses undefined** anywhere in a write, as the real one does, and its errors carry a sentence, not just the code. Nothing in the app wrote undefined.

**Two breaks still pass, on purpose:** deleting the "Nothing missing on this job ✓" line (a card is only drawn for a job with something missing, so the line never shows; left in place, not deleted) and deleting `_curJob = null` in the Not a win move (the next draw resets it anyway).

**For Jo to decide:** a job with only an old "sold by" name and no teammate id is still asked "Sold by", and a tap replaces the old name (Undo puts it back). Should a name-only job be asked? Three checks marked "[owner to confirm]" pin today's behaviour until you say (the third was labelled in round 3).

No `?v=` changed in this round: `catchup.js` is already past its `origin/main` version on this branch, which is what the asset-version rule checks.

## Update 2026-12-10 (later) — a mutation run and a second review, three more fixes

A mutation run (about 55 small breaks of `catchup.js`, `catchup-logic.js` and `stage-write.js`) and a second reviewer found gaps. The suite now has 23 sections, and every break but one fails it. The one left (Source Undo copying the saved note) cannot change what is written, because Undo now stops when a note is there.

**Fixes (each one has a check that failed first):**

- **Undo of a change order keeps an edit made since.** A change order now logs its own Undo entry with the price and change orders it wrote. Undo reads the job again and writes only if those are still the same. If the price was edited on the job page, or a change order was added or deleted on another phone, it writes nothing, leaves the Undo list and says why. Before, Undo put back the old price and list and wiped that edit.
- **Undo of a source answer keeps a note or a teammate's answer added since.** It now also stops when the job has a note, or when someone else answered it since.
- **Undo of Not a win survives a dropped signal.** A network error (unavailable, timed out) keeps the entry and says "Try again", so the exact restore is not lost. Any other failure still leaves the Undo list, as before. This is a judgement call (the reviewer's earlier point was that an Undo that can never run must not block the list); Jo can reverse it.

The PR description's line "Not tested automatically: the card buttons, the Not-a-win stage write and undo, the source undo" is out of date: all three are tested now.

## Update 2026-12-10 — the card is now tested by clicking it, and six fixes

This update replaces three lines further down: "Undo moves it back and clears the reason", "`jobValue` = original + change orders" and "a test pins the parity" (of the nine source keys). The last section's "not driven by an automated test" is no longer true.

**New suite:** `tests/catchup-card-actions-2026-12-10.test.js` (in the node bucket). It runs the real `catchup.js`, `catchup-logic.js`, `numbers-logic.js` and `stage-write.js` over a fake page and a fake Firestore. It opens the catch-up screen and taps the buttons the way the owner does. Then it checks the exact write, the job in memory, the Undo list, what the card shows next and the message. It covers every button on the won-job card (kind of work, paid by, sold by, source, install dates, review asked, review received, change order, Not a win) and Undo of each. It also covers Undo after a reload, a failed write and a user who cannot write.

**Fixes (each one has a check that failed first):**

- **Source button and read-only users.** The source button wrote even for a user who cannot write. It now stops like the other buttons.
- **Not a win leaves the card at once.** Before, the job stayed on screen as a won card and a second tap failed.
- **Undo of Not a win is an exact restore, not a second stage move.** The lost move now records what it changed (`stage-write.js` returns `lostUndo`), and a new `undoLostMove` puts exactly those fields back. It writes no new close date, history entry, note, task or Before & After report. It works only while the job is still where that move left it; otherwise it says so and leaves the Undo list.
- **No Not a win on finished stages.** Crew Scheduled, Install Done, Final Photos and Warranty Repaired show "This job is finished. To mark it lost, open the job." instead. Going back onto those stages could email the homeowner "the work is done" or draft the final invoice a second time.
- **Change orders never wipe the price.** A job price saved as text ("$12,500.00", "12,500") is read to the cent. A missing price, or text that is not plain money ("12.500,00", "about 12k"), is refused with a plain message, and nothing is written. The price is never guessed.
- **Change orders build on the price saved now.** The next change order adds its amount to the job value as saved now (read fresh before writing). It no longer rebuilds the price from the sold price plus every change order, so a price edited on the job page, or a change order added on another phone, is kept. (Its Undo did not keep them until the later update above.) The sold price (`originalJobValue`) is still set once.
- **Paid by never overwrites a job type.** Any job type already set (warranty, service…) closes the question. The button re-reads the saved job first and writes nothing if a type was set since.
- **Lead source works with the wider list in PR #3424.** Any stored answer closes the question, including keys this screen does not offer. The button re-reads the saved job and writes nothing if it already has an answer. Undo runs only while the job still has the answer this screen wrote and no referrer name; otherwise it leaves the Undo list and says why. The parity check now says what must hold on either tree: every key Catch-up offers is one the Lead Source Fixer and the rule accept. It passes on this branch and on a copy with #3424's lead-source-fixer.js and firestore.rules.

**Still open (for Jo to decide; not changed here):**

- The new questions, change orders and Not a win cannot be reached once a job has nothing missing.
- "More details" closes after every answer, and a re-render clears half-typed change-order and date fields.
- "Sold by" only offered "Me" when the reviewer ran the real app, and its hint "Shown on the job" is not true yet.
- The Sunday review still lists non-roof jobs under "Wins with no package".
- The change-order amount box asks for a minus sign that the iPhone number keypad cannot type.
- Install dates and "review received" are saved in fields nothing else reads yet.
- The three footer buttons sit in a two-column grid, so "Done" is alone at half width.
- Catch-up offers nine sources; on the combined tree the Lead Source Fixer offers eighteen.


Jo (phone, 2026-12-09): make Catch up more detailed — switch job type, offer more than roof packages, mark a job lost or not accepted, and more.

## Decided (multiple choice with Jo)

- **Kind of work** is a new lead field, `workCategory` (roof_replacement, roof_repair, gutters, siding, windows, other). `lead.jobType` already means how it is paid (insurance / cash / finance) and stays that way, shown on the card as "Paid by".
- The package question is for roof replacements; a job with no kind of work still asks, as before.
- **Not a win** moves a won job to Lost through `stage-write.js commitStageChange` (the board's own path: history, tasks, lost fields) using the existing lost-reason picker; Undo moves it back and clears the reason. No seventh lost reason (six are pinned in tests and on the public page).
- **Change orders**: the sold price stays on record (`originalJobValue`); each change order is a dated line in `changeOrders` (cents); `jobValue` = original + change orders, so booked revenue everywhere follows.
- New questions show only while empty and **never count toward "jobs done"** (so the 79 existing jobs are not reset).

## Second batch (same PR)

Grouped under a collapsed "More details (N)" on each card, shown only while empty, never counted toward "jobs done":

- **Sold by** (`soldByUid`, `soldByName`): you plus any teammate names the dashboard already loaded. Display only; the leaderboard and commissions are NOT changed (Jo chose display-only).
- **Lead source**: the owner-confirmed `confirmedSource` (same nine keys as the Lead Source Fixer and the rule; a test pins the parity). The rule needs By = you and At = now on every write, so Undo re-answers with the earlier value instead of a plain restore.
- **Install start / finish** (`installStartedOn`, `installFinishedOn`, ymd strings). Deliberately NOT `completedAt`: winback and anniversary messages read that and would fire on old jobs.
- **Review asked** sets `reviewRequested: true` only (no timestamp, so review-velocity numbers do not move; nothing is sent). **Review received** sets `reviewReceived` and an optional 1-5 `reviewRating`.

## Verified / not

Pure logic and deck rules are tested (`tests/catchup-expand-2026-12-09.test.js`); the older catch-up suites still pass. The card buttons and the Not-a-win flow (stage write, undo) are not driven by an automated test — check them on a phone before relying on them (this includes the source Undo).

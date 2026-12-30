# Customer File Explorer (J-132)

2026-12-30. Flag `customerFileExplorer`, off. A second look for the CRM's own customer page (`/pro/customer`), one
folder or section at a time. Classic Scroll stays, and stays the default for everyone.

Joe approved the mockup on Dec 30 and asked for the build as draft PRs, switched off. The design is in Drive
(AI/Handoffs, `2026-12-30_J-132_JFK-to-CLAUDE_customer-file-explorer` and its specification). This note says how it is
built and what is left.

## What Joe chose

1. Classic is the default for everyone; the choice is the person's and is remembered.
2. Every job has the same standard folders, from code. Custom folders go under Documents.
3. Calls, recordings and transcripts are internal. No share control anywhere.
4. Folders are labels on records. No file moves, no migration, no bulk write.
5. Everything is internal until someone shares it, one item at a time, after a question. Nothing sends itself.
6. One shared photo set per job, with its own numbers (#3903). Internal numbers never leave.
7. Combined packets come later.

## How it works

It is a way of showing the page, not a second page. Every panel stays where `customer.html` puts it, with the script
that fills it. `customer-explorer.js` shows the blocks of the open section and hides the rest, so each Classic tool
works here too, and a panel added later turns up in Overview by itself.

| File | Does |
|---|---|
| `docs/pro/js/customer-phone-order.js` | fetches the switch with the flag on, or on a device last using it |
| `docs/pro/js/customer-view-switch.js` | the switch, the saved choice, entering and leaving |
| `docs/pro/js/customer-explorer.js` | the map of sections, the folders, the bar, Back and Forward, the phone drawer |
| `docs/pro/js/customer-explorer-files.js` | the file lists, badges, the preview, the question before sharing |
| `docs/pro/css/customer-explorer.css` | the look, theme tokens only |

- The choice is `userSettings/{uid}.customerViewMode` (`explorer`, or anything else for Classic). A device also keeps
  `nbd_customer_view` so the page does not flash Classic first. Neither is tied to the dashboard's layouts, and a
  company-locked dashboard layout does not change it.
- The open section is in the address (`?folder=photos`).
- INTERNAL and SHARED follow the server's rules, not the switch alone: a kind `functions/portal-doc-policy.js` keeps
  private reads INTERNAL even with its switch on, a report whose link is on reads SHARED, and a paper signed by link
  reads SHARED because the portal shows it by itself. The test compares the two.
- While File Explorer is on, every "share with homeowner" button on the page asks first, whichever list it is in, then
  presses the page's own function for that one file. Classic is as it was.
- Which standard folder a file is in is worked out when the page is read. Nothing is stored for it.
- A customer's own folders are `leads/{id}/explorerFolders/{folder}` (a name) and `leads/{id}/explorerPlaces/{file}`
  (which folder one file was put in, keyed `doc_`, `env_` or `report_` plus its id). Written only when somebody makes,
  names or moves. A folder can be renamed, not deleted. A place that names a missing folder is ignored, so no file can
  disappear. Merging two customers brings both along (`functions/customer-merge-logic.js`). Until these rules are live
  the folders can't be read, and the controls for them stay hidden.
- `Element.prototype.scrollIntoView` is wrapped only while File Explorer is on: code that scrolls to a hidden section
  opens it first. Leaving puts the browser's own back.
- With the flag off nothing is fetched. Turning it off later puts Classic back at the next flags read.

## The drafts

1. **The switch and the frame.** Every existing section, one at a time, on desktop and phone.
2. **Documents as folders**: Internal, Shared, Reports, Notes, with badges, a preview, All Files, Shared on Portal and
   Needs Action. Calls join All Files in 5.
3. **The customer's own folders** under Documents and Move to folder: a new Firestore location, with rules and rule
   tests.
4. **Photos as folders**: a grid or a list with filters, the shared set, sharing one at a time, and photos nobody
   sorted as one line in Needs Action. Numbers show only while #3903's own switch (`photoNumbers`) is on, in its words.
5. **Calls**: phone calls, calls the phone assistant took, recordings made on the page and recorded visits in one list,
   each with its summary, promises and transcript, and its audio fetched only on Play. Recordings and Transcripts are
   the same rows, narrowed. No call item has a share switch, whatever its record says, and there is no link to one. A
   recording held back over consent shows no words and no sound. The page's own cards (Handled, move, brief, texts) stay
   one tap away. The filtered timeline shows in Activity Timeline as well as in Tasks.
6. **Search** in every list: names, captions, places, tags, notes, summaries, promises and transcripts, over the whole
   folder and not only the rows drawn. Each match says where it was found. It does not read inside a PDF. The walk runs on
   a 300-photo job and prints its timings.

## Checks

- `tests/firestore-rules.explorer-folders.test.js`: who can read, make, rename and move, in the rules emulator (CI).
- `tests/customer-file-explorer-2026-12-30.test.js`: the map against the real page, the address, the counts, the choice.
- `tests/customer-file-explorer-ui-2026-12-30.test.js`: the real page on the sample account in Chromium, 1440 and 390
  px, dark and light. It keeps its pictures as the `customer-file-explorer-screens` artifact.

## To turn it on (Joe's call, not done)

`feature_flags/{uid}` with `customerFileExplorer: true` for one person, or `feature_flags/_default` for everyone. Each
person still starts in Classic.

# The installed iPhone app and files: "Download PDF" left no way back (2026-12-10)

Joe tapped **Download PDF** on an estimate in the CRM he has on his iPhone Home
Screen. The screen turned into a page with no buttons and no way back. He had to
force close the app. Nothing he had saved was lost.

Nobody on this job had an iPhone. Everything below says plainly what was run
(in Chromium, with the two things that make a page "the installed iPhone app"
forced on) and what was only read. **The real-phone check near the end is still
needed.**

Related: [IPHONE-ANDROID-PARITY-2026-11-25](IPHONE-ANDROID-PARITY-2026-11-25.md)
(the earlier installed-app findings).

## Update, later on 2026-12-10: the repair pass

Two independent reviewers tested the change before it went up for review and
reported twenty things. This is what changed because of them. The sections
below were corrected in place where they had gone stale. Still nobody had an
iPhone: every result is Chromium with the installed-iPhone flags forced, or a
fake window in Node.

Fixed on every platform:

- **Download PDF with no signal.** The PDF buttons' code had moved to a file
  fetched on the first tap, so a rep who lost signal after the page loaded got
  "PDF engine unavailable" where `main` downloaded. The file is now fetched
  four seconds after start-up and again whenever a document opens, so the
  offline store has it before anyone taps. What is left: signal lost within
  about four seconds of the first load after an update.
- **Download PDF while another document opens.** It carries on with the
  document on screen, as it did on `main`. (The first version dropped the tap
  with nothing said.) One exception since the third pass: when the wait was for
  a signature pad that did not answer, nothing is made for either document.
- **No other platform downloads the iPhone share tools** (14.6 KB) on its first
  Download PDF any more.

Fixed in the installed iPhone app:

- A document that is only a link no longer says "Open PDF in new tab" and
  "use Download in the toolbar". It names the two buttons that are there.
- **View** on a filed PDF (customer page, Documents) opens in the in-app
  viewer. It used to open a blank window and, if the phone refused that, send
  the app's only window to the PDF: the dead end Joe reported.
- **Warranty Certificate** on an estimate opens in the in-app viewer.
  **Open signed PDF** and **View** on a payment's proof skip the blank window
  and go to the share sheet.
- A message from the page no longer lies on the buttons it talks about. While
  the viewer is open the message lane starts above the viewer's footer, and
  the "Your PDF is ready" card sits above messages. (Since the third pass it,
  and the Preview sheet, also sit above every CRM overlay.)
- A plain link to a file on this site, and a same-site file address with no
  file extension under `/assets/` or `/api/`, go to the share sheet instead
  of replacing the app window. No CRM screen has either today.
- A long document is drawn less sharply when full sharpness would need a
  drawing surface over 16 million pixels (six pages and up). This lowers a
  risk. It is not proof: see "Still unknown".
- A double tap on Share PDF leaves no "ready" card behind when the phone
  answers the second request with "a share is already open". When sharing
  keeps failing, the card now names another way: "open the CRM in Safari
  instead".

Reported and not changed:

- A tap on Share PDF or Preview PDF while the other one is still preparing is
  dropped with nothing said. It needs a small design (remember the last
  choice, or dim both buttons), not a one-line fix.
- Preview pages are not redrawn when the phone is turned, so they look soft in
  landscape. Cosmetic.
- Older wording: "Click OK" on a phone, "No save handler wired for this
  document", and "exported" before the share sheet has been used. Changing
  them changes other platforms or costs start-up bytes. The second is easier
  to reach now: a filed PDF and the warranty certificate open in the viewer,
  whose footer still offers Save to Customer.
- A newer viewer file with an older loader file would blame the connection.
  The reviewer could not produce that mix and neither could we.

## Update, night of 2026-12-10: the third pass (after the second review)

Two more independent reviewers re-tested the repaired branch (`7dfaddfed`) and
passed it with nits: nothing that stops the owner's story, and no defect above
"low". They could not break the installed-iPhone flow in Chromium. Nothing was
run on a real iPhone or in WebKit. Five things were repaired; each has a check
that was run red first.

- **The "Your PDF is ready" card and the Preview sheet hid behind CRM
  overlays.** They sat at z-index 10003 and 10001; Month Close, the price book,
  the lowes import, the agent inbox and others sit at 10050 to 10100 (payment
  backfill 10080), the canvasser at 100001, so a download tapped inside one of
  them showed nothing until the overlay closed. The sheet is now at 200000 and
  the card at 200001: about 100,000 above the highest overlay found by
  searching `docs/pro/css` and `docs/pro/js` (100001, `canvasser.css`) and
  above the highest message (100000, `role-gate.js`), with the card above the
  sheet. They stay under the app's own notices: the confirm dialog
  (2147483000), `standalone-compat.js`'s notice (999999) and the load-status
  banner (2147483646). Pinned in Chromium with stand-in overlays at 10050,
  10100 and 100001, and with overlays and messages that come up AFTER the card
  (an equal z-index would be won by the later one, which is how a one-line
  mutant had survived). The real Month Close screen could not be opened on the
  sample account (its flag is off), so the proof is stand-ins at its height.
- **A signature pad that answered after 3 seconds produced an unsigned
  Save, Print or Download PDF** with a normal success message, on every
  platform (the 3 second limit started to work in the first repair pass, but
  nothing read its result). Now a pad that has not answered by 3 seconds stops
  the action and says "The signature box did not answer. Wait a moment and try
  again." Save to Customer, Print, Download PDF, Share PDF and Preview PDF all
  stop; nothing is saved, printed, downloaded or shared; a late answer is
  ignored; the next tap works. A pad that answers within 3 seconds works as
  before, and a document with no signature box still waits for nothing. If the
  document left the screen in the meantime, no message appears over the next
  one, for Download PDF, Share PDF and Preview PDF (so "another document opens
  while the pad is asked" now makes nothing for either document; it used to
  download the new one). Save to Customer and Print did not have that guard
  until 2026-12-11: see "Last small repairs" below.
- **The last PDF and its document stayed in the app's memory** after the viewer
  closed. The viewer now tells the export file to let go when it closes and
  when another document opens (`NBDDocViewerExport.forget()`), and a PDF that
  finishes after its document left the screen is not kept at all. A second
  Share PDF of the same open document still reuses the kept file.
- **Two guards had no test:** the card's Share button ignores a second tap
  while the first share sheet is open (and so does the Preview sheet's), and
  the card stays above a message that arrives after it. Both are pinned; the
  double-tap pins were checked by taking the guard out (the suite goes red).

Seen by the reviewers and left, on purpose:

- **Offline within about 4 seconds of the first load after an update** (R-2,
  D-RESIDUAL-OFFLINE): the PDF buttons' file is fetched 4 seconds after
  start-up, so a rep who loses signal inside that window gets "PDF engine
  unavailable" on the first Download PDF until the phone is online once. The
  clean fix is to list the file in the service worker's install step, which
  needs that worker's cache version raised; not done here.
- **The first Share PDF on a slow build ends in the card** (D-FIRST-TAP-CARD):
  one more tap. Whether iOS's tap window is as long as Chromium's is not
  known (see "Still unknown").
- **Long documents are softer** (D-LONGDOC-QUALITY), and a per-side canvas
  limit of 16,384 pixels (if iOS has one) is not checked. Page-sized slices
  would fix both; needs the phone first.
- **At 320 px the footer's "Save to Customer" is cut off** (D-NIT-320): the
  same on `main`; not caused by this change.
- **A relative `#` now opens the current page, not the site root, on installed
  non-iPhone apps** (R-5): only for a gallery photo whose address is not
  http(s) (`dashboard-widgets.js` L861).
- **Blank-window and external-link paths still outside the net**
  (D-OTHER-BLANK-WINDOWS): the ten fallbacks and in-person signing under
  "Follow-ups", and the plain `View` link in `customer-documents.js` for an
  outside address. Not run on a phone.
- **Wording** (D-NIT-WORDING: "Estimate PDF exported" before the sheet is
  answered, a second PDF-button tap dropped while preparing, soft landscape
  preview, "No save handler wired for this document"): as listed under
  "Reported and not changed" above and in follow-ups 12 to 14.

### Last small repairs (2026-12-11, after the final review)

The final independent review found five small things. Nothing was run on a
real iPhone or in WebKit.

- **The stale-message guard now covers Save to Customer and Print too**
  (D-STALE-MSG-SAVE-PRINT). The third pass said "no message appears over the
  next one" as if it held for every button; it held for Download PDF, Share PDF
  and Preview PDF only. Save and Print still showed "The signature box did not
  answer. Wait a moment and try again." (status line and error toast) over a
  document that was closed or replaced while the pad was being asked. Now they
  take the document on screen before the wait and say nothing when it is no
  longer the one on screen. A real "Sign required" reply from the pad is still
  shown as before. Pinned in `tests/doc-viewer-installed-pdf-2026-12-10.test.js`
  (closed, another document opened, and the control: still open, the message
  appears); 4 of those checks fail on the code before.
- **CRM messages and banners wait under the Preview sheet and the "Your PDF is
  ready" card while one is open** (D-TOASTS-UNDER-SHEET), by design. The toast
  lane (10002), the role-gate message (100000) and the two status banners
  (offline 10006, lead-alert 10007) sit below the sheet (200000) and the card
  (200001), so a message raised while one is up shows when it closes. The sheet
  and the card carry their own status line for what happens inside them. The
  confirm dialog (2147483000), the `.sa-overlay` notice (999999) and the
  load-status banner (2147483646) stay above them, so an app notice is never
  hidden.
- **`NBDDocViewerExport?.forget?.()`** (D-FORGET-OPTIONAL-CALL): the viewer now
  tolerates an export file that has no `forget`. That can only happen if a
  phone has an older cached `nbd-doc-viewer-export.js` (from before the third
  pass) next to the new viewer. It cannot happen today because nothing from this
  PR has shipped; it costs 4 bytes and keeps a cache mix from throwing in
  `open()` and `close()`. Pinned by a check that opens, replaces and closes a
  document with an export object that has no `forget` (fails on the code
  before).
- **Two guards that had no test are pinned.** The Preview sheet's Share PDF
  button works again after a failed share and after a successful one (so the
  `busy` flag is let go on both paths), and a second action's wait for the
  signature pad is not freed by the first one's 3 second limit (Save, then
  Download PDF 1.5 s later, the pad answers at 3.2 s: the second one makes the
  signed PDF). Each was checked by undoing it by hand in a scratch copy: the
  suite goes red.
- **Start-up size:** this adds 130 bytes to the dashboard (2,685,108 of
  2,685,952 shipped, 844 left) and to the customer page (1,416,586 of
  1,418,240), and nothing to the first-paint part (88,852 of 90,112).
  No limit was raised and no `?v=` changed (nothing from this PR has shipped).

## The cause

The CRM installed on an iPhone Home Screen has **one window and no browser
bar**. There are no tabs, no Back button and no address bar. If anything
replaces that one window, the app is gone until it is force closed.

The document viewer's buttons did exactly that, in three ways:

- **Download PDF, no server copy** (every Insurance Scope, any estimate whose
  server render failed, any document waiting for a signature): the PDF was
  built on the phone and then "downloaded" by clicking a hidden link. On the
  installed iPhone app a download takes over the window and shows the bare PDF.
  The message "PDF saved to downloads" was shown before the click, so it was
  never true there.
- **Download PDF, with a server copy**: the PDF link was opened "in a new tab".
  The installed app has no tabs.
- **Print**: the small script that prints from inside the preview is refused by
  the CRM's own security policy, on every platform. So 0.8 seconds later the
  viewer always opened a second window and wrote the document into it.

The same trap existed for every other "download" in the CRM (CSV exports, the
customer page's estimate export): they all click a hidden download link.

A second, separate fault was found on the way: when a document had a signature
box and the signature pad did not answer, the wait for it had a 3 second limit
that could never fire. Save, Print and Download PDF then did nothing at all,
with no message, on every platform. (Fixed in the repair passes: the limit
works, and a pad that has not answered by then stops the action with a message,
see the third pass above.)

## What was proven, and what was only read

**Run in Chromium** (the real CRM code, the sample account, `navigator.standalone`
and a touch screen forced):

- Before this change, Download PDF with those flags starts a download (the new
  browser suite fails 12 of 38 checks on `main`).
- Before this change, on a desktop: a V2 estimate document has no signature
  boxes and downloads in 6 to 7 seconds; an unsigned contract answers
  "Sign required: homeowner, rep" in half a second; a document whose pad never
  answers showed nothing for 16 seconds and more (the hang).
- After this change, everything in "What this change does" below, and the list
  under "Tests".

**Only read, not run:** what an iPhone does with a download or a PDF in a Home
Screen app. The sources are WebKit bug reports 290847, 236943, 231892 and
275288. The bug pages themselves could not be opened from the work session, so
these were read **as search-result summaries only**. They agree with what Joe
saw, but they are the weakest link in this note.

**Not known at all:** which estimate format Joe used, his iOS version, and
whether the server render is failing for him. No production data was read.

## What this change does

| Platform | PDF buttons in the document viewer | What happens |
| --- | --- | --- |
| Installed iPhone / iPad app | **Share PDF** and **Preview PDF** (in place of Print and Download PDF). Save to Customer and Email stay. | See below. Nothing downloads, no window opens, the page never leaves. |
| iPhone in a Safari tab | Print, Download PDF | As before. |
| Android installed app, Android Chrome | Print, Download PDF | As before. |
| Desktop browser, Mac Dock app | Print, Download PDF | As before: the same download, the same messages. |

In the installed iPhone / iPad app:

- **Share PDF** shows "Preparing PDF…", makes the PDF as a file and opens the
  phone's share sheet with it (Save to Files, Print, Mail, Messages, AirDrop).
  The server's copy is used when it can be fetched and nothing is waiting to be
  signed; otherwise the PDF is built on the phone. A second tap shares the same
  file at once.
- A phone only lets a share sheet open shortly after a tap. If making the PDF
  takes longer than that, a small card says **Your PDF is ready** and its
  **Share PDF** button opens the share sheet from a fresh tap.
- **Preview PDF** opens a full-screen sheet over the viewer and draws the real
  pages of that same PDF, with **Back** (returns to the viewer exactly as it
  was) and **Share PDF**. A line reads "Page 1 of 5". The page drawer (pdf.js,
  1.7 MB) is fetched only when Preview PDF is tapped. Pages are drawn as they
  come near the screen and let go of when they scroll away, at no more than
  twice the screen's width in pixels, because memory is tight on a phone.
- If the pages cannot be drawn (pdf.js needs iOS 17.4 or newer), the sheet says
  "The pages can't be shown here. Tap Share PDF to save, print or send the PDF."
  and Share PDF still works.
- Every wait ends. The server copy gets 20 seconds, the whole job 90 seconds,
  the signature pad 3 seconds (a pad that has not answered stops the action:
  "The signature box did not answer. Wait a moment and try again."). Any
  failure ends in a short plain message with the buttons still working. The
  status never says "saved to downloads".
- If a Print request reaches the viewer anyway, it goes to Share PDF (the share
  sheet has Print). It can never open a window.
- The other downloads (CSV export, the customer page's estimate export) are
  caught by one safety net and go to the share sheet too.

On every platform: the wait for the signature pad now really ends after 3
seconds, and when the pad has not answered by then Save to Customer, Print,
Download PDF, Share PDF and Preview PDF stop and say so (nothing is saved,
printed, downloaded or shared unsigned); a PDF build that fails no longer
leaves an invisible cover over the page.

### Where the code is

- `docs/pro/js/file-handoff.js` (`window.NBDFileHandoff`): the one place that
  hands a file to the share sheet, the "Your PDF is ready" card, the frame of
  the preview sheet, and the safety net for hidden download links. The net is
  installed only in the installed iPhone app.
- `docs/pro/js/nbd-doc-viewer-export.js` (`window.NBDDocViewerExport`): the PDF
  buttons' work for every platform, moved out of the start-up file, and the
  page drawing for Preview PDF. Fetched four seconds after start-up and
  whenever a document opens, ahead of the first tap (ScriptLoader `docexport`
  bundle), so the buttons also work with no signal. It keeps the last PDF for
  a second Share PDF of the same open document and lets go of it when the
  viewer closes or another document opens (`forget()`).
- `docs/pro/js/nbd-doc-viewer.js`: the footer and a small stub.
- `docs/pro/js/standalone-compat.js`: sets `window._iosApp`, loads
  `file-handoff.js` at start-up in the installed iPhone app, and keeps file
  addresses out of `window.open` and out of tapped links.
- The buttons that used to open a blank window, each with its own check for
  the installed iPhone app: `docs/pro/js/customer-documents.js` (View on a
  filed PDF, Open signed PDF), `docs/pro/js/customer-bootstrap.module.js`
  (Warranty Certificate), `docs/pro/js/invoice-pipeline.js` (payment proof).

Start-up size, as the minified bytes the deploy ships (measured with the
pinned minifier the budget test uses; no limit was raised): the dashboard
ships 2,684,978 bytes of start-up script (limit 2,685,952; 2,685,438 on
`main`) and the customer page 1,416,456 (limit 1,418,240; 1,416,292 on
`main`). The scripts that hold back the first paint are 88,852 bytes (limit
90,112; 88,406 on `main`, the growth is `standalone-compat.js`). The third
pass added 174 bytes to the dashboard and to the customer page (the viewer's
stop-and-say-so message and its two hand-overs to the export file) and nothing
to the first-paint part: 974 bytes were left under the dashboard limit, and the
customer page was 164 bytes above `main`. The last small repairs (2026-12-11)
added 130 more: 844 bytes are left under the dashboard limit, and the customer
page is 294 bytes above `main`.

## Check on a real iPhone (about two minutes)

Use the CRM from the Home Screen icon. Close it once and reopen it first, so it
has the new version.

1. Open an estimate the way you did when it went wrong, until you see the
   document preview with its row of buttons along the bottom. The row should
   read **Save to Customer, Email, Share PDF, Preview PDF**. There should be
   no Print and no Download PDF.
2. Tap **Share PDF**. You should see "Preparing PDF…" and then the iPhone share
   sheet with the PDF in it. (If a card says "Your PDF is ready", tap its
   Share PDF button.) Choose **Save to Files**, then check the PDF opens in the
   Files app.
3. Back in the CRM you should still be on the estimate preview. Tap
   **Share PDF** again. The share sheet should open right away. Choose
   **Print**, look at the print screen, cancel it.
4. Tap **Preview PDF**. The pages should appear inside the app with **Back** at
   the top left. Scroll to the last page. Tap **Back**. You should be on the
   estimate preview again.
5. Tap **Close**. You should be back on the customer.
6. On the customer page tap the small export button on an estimate row (the
   tray with an arrow), and in the CRM list tap **Export CSV**. Each should
   open the share sheet. Neither should leave the app.
7. On the customer page, under Documents, tap **View** on a filed PDF. It
   should open inside the app with **Share PDF** and **Preview PDF** along the
   bottom. Tap both. If Preview PDF says the PDF cannot be shown, tell us.
8. Tap the shield button (Warranty Certificate) on an estimate row. The
   certificate should open inside the app the same way.
9. If you have a long document (six pages or more, for example a long
   Insurance Scope), tap Share PDF on it, save it to Files, and check that
   every page has its content.
10. Tell us: the iOS version (Settings, General, About), which estimate format
    you used, and for any step that went wrong, the step number and a
    screenshot. If the app ever shows a page with no buttons again, force close
    it and tell us which step did it.

## Still unknown (needs the phone, or production)

1. Whether the share sheet on his iPhone offers Save to Files and Print for a
   PDF file from the installed app, and whether a second share in the same
   session works.
2. How long a tap stays "live" for sharing in his version of Safari, and how
   long a real estimate takes to build on his phone. In Chromium a tap lasts 5
   seconds and a short document took 3 to 4. If the phone is slower he will see
   the "Your PDF is ready" card every time, which works but costs one more tap.
3. Whether the storage bucket lets the site fetch a signed PDF link. If it does
   not, the PDF is built on the phone instead (fine); a document that is only a
   link is then shared as a link, and Preview PDF says it cannot be shown.
   View on a filed PDF now depends on this too: its link is good for ten
   minutes.
4. Whether a long document builds on the phone at all. The builder draws the
   whole document on one surface, and iPhones are widely reported to refuse one
   over 16,777,216 pixels (that figure was not measured here). At full
   sharpness that is passed at six pages. Since the repair pass a document that
   long is drawn less sharply to stay under 16 million. Whether that is enough
   on his phone needs a six-page and a twelve-page document on the phone. If a
   build fails he gets "PDF failed" and a message, not a dead end.
5. What `window.open('')` and `window.print()` do in the installed app. This
   decides the follow-ups below about Print and in-person signing.
6. What the phone does with a blank window. This no longer decides anything for
   View on a filed PDF, the Warranty Certificate, Open signed PDF or a payment's
   proof (none of them asks for one in the installed iPhone app now). It still
   decides in-person signing and the dormant fallbacks under "Follow-ups".
7. If pdf.js once failed to load on a bad connection, whether the next
   Preview PDF tap works without restarting the app. In Chromium it does.
8. What the phone answers to a second share request while the share sheet is
   open. The double-tap fix assumes the name the web standard gives it
   (InvalidStateError). If the phone uses another, the "ready" card can still
   be left behind after a double tap; it is harmless.
9. Whether his iOS has the two browser features the message-lane fix uses
   (CSS `:has()`, iOS 15.4 and newer; ResizeObserver, iOS 13.4 and newer). On
   an older phone messages sit where they did before.

## Follow-ups (not in this change)

From the design, in order:

1. After the phone check, because today's behaviour there is unknown and may be
   acceptable: the buttons that open a window after a wait (`dashboard-api.js`
   L304, `expenses.js` L726, `price-import.js` L258). Move them to fetch the
   file, then hand it over. (Done in the repair pass, for the installed iPhone
   app: `customer-documents.js` View on a filed PDF, which assigned an outside
   PDF link to the app's window, and Open signed PDF; `invoice-pipeline.js`
   payment proof.)
2. Documents written into a blank popup. The customer-page Warranty
   Certificate now opens in the viewer in the installed iPhone app (repair
   pass). Still to do: ten dormant fallbacks that only run when the in-app
   viewer is missing (`supplement-ui.js` L830, `maps-routing.js` L3056,
   L3118, L3484, L4694, `warranty-cert.js` L546, `photo-report.js` L316,
   `estimates.js` L1022, `document-generator.js` L1413,
   `estimate-finalization.js` L1366). Decide what the installed app does with
   `window.open('')` and `about:blank` once the phone check shows what iOS
   does (in-person signing opens one first at `estimate-v2-ui.js` L5793 and
   L6907).
3. Move each download caller to call the hand-off itself, so its success
   message is true (PDF first: `customer-bootstrap.module.js` L3875,
   `email_system.js` L336; then the CSV, zip and image exports). Then add a
   ratchet test so no new hidden download can be added.
4. App-owned pages that open "in a new tab" need an in-app surface with Close.
   (The How-To and help-icon links were fixed on this branch.)
5. Print outside the installed iPhone app: load the preview's print listener
   from a same-origin file so the security policy allows it, have it
   acknowledge, and open the second window only when no acknowledgement
   arrives. Fix Print and Save on link-only documents.
6. The viewer's Email wording, and the Success Tracker and Workout installed
   apps, which do not load `standalone-compat.js`
   (`daily-success/js/measurements-ui.js` L195, `daily-success/js/app.js` L759).

Found while testing this change:

7. On the customer page, the "Rendering Invoice…" toast lies over the viewer's
   footer buttons for about 5 seconds on a phone (measured at 390 px). It did
   before this change too. The buttons work once it fades. Fixed in the
   installed iPhone app by the repair pass (messages start above the footer
   while the viewer is open); other phones are as before.
8. Outside the installed iPhone app, the viewer's status line still sits over
   the footer buttons on a phone for 2.5 seconds after each message. In the
   installed app it sits above the footer.
9. In a link-only document the placeholder inside the preview still has an
   "Open PDF in new tab" link. Fixed in the installed iPhone app by the repair
   pass; other platforms keep the link.
10. Preview PDF draws pages at twice the screen width at most, so text goes
    soft when pinched in a long way. Share PDF gives the full-quality file.
11. The CI job that runs the browser walks (`pro-demo-zero-network`, 30 minute
    limit) gains two runs of the new walk, about a minute and a half each on a
    quiet machine.

From the repair pass:

12. The viewer offers Save to Customer on documents that have nothing to save
    (a filed PDF, the warranty certificate, a link-only document) and answers
    "No save handler wired for this document". Hide the button there, or say
    it plainly.
13. A tap on Share PDF or Preview PDF while the other is still preparing is
    dropped with nothing said.
14. Preview pages are not redrawn when the phone is turned.
15. Same-site file addresses with no extension outside `/assets/` and `/api/`
    (`/calendar/…`, `/tenant-logo/…`, `/deal/…/photo/…`) would still replace
    the app window if a CRM screen ever opened one. None does.

## Tests

- `tests/doc-viewer-installed-pdf-2026-12-10.test.js` (269 checks, 253 before
  the last small repairs): the real
  viewer, script loader, hand-off and export files in a fake window, platform
  by platform. On the code before the two buttons it fails 66. The third pass
  rewrote the signature-pad checks (a silent pad stops the action and says so,
  on every platform; an answer at 4.5 seconds is ignored; an answer at 1
  second is used; a document with no signature box waits for nothing) and
  added the checks that the kept PDF is let go; 27 of its checks fail on the
  code before that pass, and each repair was also checked by undoing it by
  hand (every one turned the suite red).
- `tests/installed-iphone-file-handoff-2026-12-10.test.js` (97 checks): the
  sample account in Chromium with the installed-iPhone flags forced. The third
  pass added 18 (9 fail on the code before it): the card and the Preview sheet
  are what a tap reaches inside stand-in overlays at 10050, 10100 and 100001
  and under later ones and later messages, and stay under stand-ins at 999999
  and 2147483000; undoing each z-index change by hand turned it red. Share PDF
  reaches the share sheet with a real PDF file; a slow build ends in the ready
  card; Preview PDF draws page 1 with ink on it and Back returns; the Warranty
  Certificate button opens the viewer; a message lies on no button; a plain
  link to a file goes to the share sheet; no download, no new window, the page
  never changes address, no security-policy violation; with the flag off (an
  iPhone Safari tab, a desktop browser) Download PDF still downloads; and a
  desktop browser under the real offline worker still downloads after the
  signal is cut. Runs in CI on the readable files and on the minified build.
- `tests/installed-iphone-open-buttons-2026-12-10.test.js` (49 checks): the
  four buttons that opened a blank window, in a fake window on three
  platforms.
- `tests/file-handoff-2026-12-10.test.js` (166 checks, 161 before the last
  small repairs; the third pass pins the double-tap guard of the card's and
  the sheet's Share button, the last repairs pin that the sheet's button works
  again after a failed and after a successful share),
  `tests/standalone-compat-file-windows-2026-12-10.test.js`,
  `tests/standalone-compat-relative-links-2026-12-10.test.js`: the hand-off and
  the installed-app patches on their own.
- `tests/pdf-export-walk-2026-10-16.test.js` (the desktop download) passes
  unchanged.

A browser test cannot show what an iPhone does once the share sheet is asked
for. That is what the two-minute check above is for.

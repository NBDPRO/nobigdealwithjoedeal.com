# Mobile booking flow walk — 2026-11-28

The inspection booking flow walked end to end at **375×812** on a local preview of `docs/`
(`npx http-server docs`). Entry points: the homepage, `/areas/mason-oh` (town page) and
`/services/roof-repair-mason-oh` (service page), each through to `/inspect`, then every step of the
form and both thank-you paths.

**No lead reached production.** On the preview, `window.submitPublicLead` and the
`updatePublicLeadIntake` fetch were replaced in the page with stubs before any submit, and the GA4
and Clarity beacons were swallowed so the test taps never reached analytics.

PR #3311 (a11y pass on the lead pages) was open and in conflict while this ran. It already covers
field edge contrast, the focus ring, the scheduling-choice error landing at the end of the form, and
moving focus to the thank-you heading, so none of that is redone here. Its hunks and these do not
touch the same lines.

## What was checked

| Check | Result |
|---|---|
| Entry links to /inspect (homepage, town, service) | All "Book a free inspection" buttons 45–56px tall; the sticky bar's Book button 48px |
| Keyboard per field | Name `text` + `autocomplete=name`; address `street-address`; phone `type=tel inputmode=tel autocomplete=tel`; email (thank-you step) `type=email autocomplete=email` |
| Zoom on focus | Every input, select and textarea computes to 16px on a phone (page rule plus intake-extras.css) |
| Tap targets in the form | Fields 50px; scheduling choices are whole-label targets 59–79px; consent label 192px; submit 51px; selects 44px; referral `<summary>` 44px |
| Empty submit | Inline message right under the name field, focus on the name field, every bad field marked red |
| Valid fields, no scheduling choice | Message lands after the fine print, off screen (#3311 moves it under the choices) |
| Calendar choice → thank-you | "Pick your time", Pick My Time carries name/phone/address, "What happens next" list, add-details step |
| Contact-me choice → thank-you | "Joe will reply within 24 hours, usually the same day", focus on the confirmation |
| Add-details step | Bad email caught inline; a story saves ("Thanks, that's on your request now.") |
| Failed send | "Something went wrong. Please call or text Joe at (859) 420-7382." with a tel: link; the button resets |
| GA4 form events | `form_error`, `inspect_form_error`, `form_step_complete` (step 1), `form_step_view` (step 2) all fired; untouched by this PR |
| Quick form on town/service pages | Submit → "Got it!"; fallback call link measured |

## Found and fixed

1. **The sticky Book/Call/Text bar sat over the keyboard.** While a text field had focus the fixed
   bar stayed up; where the browser shrinks the viewport for the keyboard (Android Chrome) it sat
   right above the keys, over the field being typed in. `nbd-mobile.css` now hides it while a text
   input or textarea has focus. Radios, checkboxes, file pickers and selects open no keyboard and
   keep it. Verified with a real tap: bar `display:none` with the name field focused, back on a
   radio tap.
2. **"Book free inspection" stayed on the bar after booking.** On /inspect it pointed at
   `#inspectForm`, which is hidden once the request is in; on a town or service page it sent someone
   who had just used the quick form to /inspect to book again. The Book button now goes once
   `#inspectSuccess` is `.visible` or a quick form's `.qlf-ok` is filled. Call and Text stay and
   share the width (168×48 each).
3. **Quick-form phone fallback was 34px tall.** "Call or text (859) 420-7382" under every town and
   service page quick form is now 44px (`quick-lead-form.css`).
4. **The phone number in /inspect's failed-send message was an 18px inline link**, at the one
   moment the form has let the homeowner down. Padding cancelled by a matching negative margin gives
   it a 44px tap area without changing the sentence's line height; it is bold and underlined. Same
   rule for the add-details status line.
5. **Referral-code field** (thank-you step) now has `autocomplete="off" autocorrect="off"
   spellcheck="false"`, so a phone doesn't offer a name or "correct" a code like JOHN-AB12.

Guard: `tests/mobile-booking-flow-2026-11-28.test.js` (node bucket, 5 checks; all 5 fail on the
pre-fix files).

## Not changed (noted)

- The scheduling-choice error position and the thank-you heading focus are #3311's.
- The "Book free inspection" bar button on /inspect before submit jumps to the form the visitor is
  already in. Harmless, left alone.
- Inline links in body copy (e.g. "My calendar is open", 19px) are inline text links, which the
  44px rule exempts.

## Screenshots

Before/after phone shots (375×812) were sent to Joe with the PR: the form, the thank-you screen with
the old and new bar, the field focused with the bar gone, and the failed-send message.

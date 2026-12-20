# Installed app on Android would not scroll (2026-12-19)

**Reported:** Joe, 2026-12-19, OnePlus 9, the installed NBD Pro app. Job Templates and many other dashboard pages would not scroll; taps on the header, the bottom nav and some buttons still worked. Fully closing and reopening the app did not help.

## Cause

`docs/pro/css/dashboard-app.css`, inside `@media (display-mode: standalone)`:

```css
html, body { overscroll-behavior: none; }
```

On a phone (<=768px) the "MOBILE SCROLL FIX" block makes `<html>` the page's scroller (`html{overflow:auto}`) and gives `<body>` `overflow-y:auto` with `height:auto`. Because `<html>` is not `overflow:visible`, body's overflow is not handed to the viewport, so body is a scroll container of its own with nothing to scroll. Newer Chrome applies `overscroll-behavior` to such a box, so every swipe stopped at `<body>` and never chained up to `<html>`. Only the installed app matched the media query, which is why a browser tab still scrolled.

Nothing in the Dec 17 or Dec 19 merges touched scrolling. The phone's Chrome updating is what exposed the rule.

## How it was reproduced

Firebase emulators plus Playwright at 412x915 and 360x800 with touch, a real touch swipe through CDP `Input.dispatchTouchEvent` (`Input.synthesizeScrollGesture` does not drive touch in the headless shell). Headless Chromium has no display-mode emulation, so the test switches every `(display-mode: standalone)` media rule on in place.

| Chrome for Testing | tab | installed app (rules on) |
|---|---|---|
| 141.0.7390.54 | scrolls | scrolls |
| 159.0.8154.6 (what @playwright/test 1.65 drives) | scrolls | **0 px** on Job Templates, Home, D2D |

A plain page with the same html/body rules shows the same split: 159 stops at body with `overscroll-behavior:none`, scrolls with `auto`.

## Fix

Keep the rule on the root only: `html { overscroll-behavior: none; }`. The root is still the element that owns pull-to-refresh and the bounce. After the fix, Job Templates, Home, D2D, CRM (sample leads), Templates, Products and Settings all scroll in both modes at 412 px.

## Guard

`tests/e2e/phone-scroll-2026-12-19.spec.js` (@shard1): Job Templates, Home and D2D must move at least 100 px under one finger swipe at 412 and 360 wide, in a tab and as the installed app. It fails on the old rule ("installed app job-templates: a swipe moved the page 0px").

## Not affected

- `customer.html` and `portal.html` do not load dashboard-app.css and have no body `overscroll-behavior`.
- `esign.css` sets `html, body { overscroll-behavior:none }` but its body is `overflow:visible`, so it is not a scroll container there.

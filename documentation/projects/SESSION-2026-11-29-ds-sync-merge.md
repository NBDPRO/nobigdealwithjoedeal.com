# Session 2026-11-29: Daily Success sync that does not lose edits

Branch `claude/ds-sync` (the SYNC lane of the 2026-11-29 Daily Success run). Source: the 2026-11-29 audit, quick wins 5 and 6
and big upgrade 2. Builds on [the 2026-11-14 audit fixes](SESSION-2026-11-14-daily-success-audit-fixes.md) and
[the sync chip](SESSION-2026-11-09-ds-flow-batch-2.md).

## What changed

| Item | Before | Now | Where |
|---|---|---|---|
| Push on hide (QW5) | A save started a 2 s timer; the phone freezes a hidden page before it fires, so the cloud kept the old page until the next open. | Going to the background (`visibilitychange` to hidden) or closing (`pagehide`) sends the waiting save at once, after asking `app.js` to save an edit still on screen. | `ds-firebase-sync.js` `pushSaved`, `pushOnHide` |
| Stuck push (QW5) | A commit that never answered held the push for good: later saves waited behind it and the chip sat on SYNCING. | A cloud write (pages, settings, workouts) that has not answered in 20 s, plus 0.3 s for each document it carries (so a first backup of hundreds of pages is not cut short), counts as failed and the usual retry takes over. Offline is not a failure: the write stays queued, as before. Two pushes waiting behind a third no longer start together. | `ds-firebase-sync.js` `answered` |
| Push before the first pull (found while testing) | Until the sign-in pull answered, the sync knew nothing of the cloud, so a save pushed EVERY local page whole, over newer copies from other devices. After a failed pull the same; with the sync paused for an account switch it sent the previous account's pages into the new account. | A save waits for the first pull. That pull's own merge sends it. | `ds-firebase-sync.js` `_pulled` |
| Second window (QW6) | Every window holds all pages in memory and `savePages()` writes the whole list, so an older window saved over what another had saved since. | The save is merged with the stored list when another window has written; the other window's save is loaded when nothing is being typed. | new `js/ds-tab-guard.js` |
| Per-field merge (BU2) | Same page edited on two devices before either pulled: one device's whole page replaced the other's, decided by the two clocks. A push sent the whole page, `''` in every field that device had not filled. | Fields are stamped, merged and pushed one by one. | `js/ds-sync-logic.js` `stampChanged`, `mergePage`, `pushPatch`; `ds-firebase-sync.js` `_seen`, `whatToSend` |

## How the per-field merge works

A page can now carry `fm`:

```
fm = { d: { <data key>: ms }, p: { <other page property>: ms }, f: ms }
```

- `d` / `p`: when that field was last changed. `stampChanged` writes it for exactly the fields a save changed. A first collect
  (every field written as `''`, four blank Exercise Log rows) changes nothing typed, so it stamps nothing and no longer bumps `mt`.
- `f`, the floor: every field with no stamp of its own is "as of f". The first stamp on an older page sets it to the page's `mt`.
- A page whose `mt` is past all of its stamps was last written by code that does not track fields. Its whole page is as of `mt`.
  That is the old whole-page rule, kept as the fallback. Two copies with no `fm` at all are merged exactly as before.
- A stamp is `max(clock, newest stamp already on the page + 1)`, so an edit made after seeing another device's value is the
  later one even from a slower clock.
- One rule goes past the clocks: a typed field that carries its own stamp never loses to nothing typed, unless that field was
  cleared on purpose (its own stamp) after it was typed. A whole-page claim cannot blank a stamped field. A typed field with no
  stamp of its own does lose to a later whole-page claim (review fix, below).
- A push sends only what the device holds that the cloud copy it last saw does not. `set(merge)` leaves the rest of the cloud
  page alone.
- Lists (`exercises`, `objections`, `commissions`) and `kpi` are one field each: on a clash the later one stands whole.

## What is and is not guaranteed

- **Push on hide is started, not promised to finish.** The page asks Firestore to commit; whether the request leaves before the
  phone freezes the page was not measured on a real iPhone. `ds-firebase-sync.js` uses `getFirestore()` on the default app.
  On Daily Success and the Workout page `auth-init.js` runs first (module scripts run in document order) and `nbd-auth.js`
  creates that Firestore with a persistent IndexedDB cache (one tab on iOS, several elsewhere), so a commit that reached the
  cache is sent the next time a signed-in page opens. A commit cut off before it reached the cache is not queued anywhere. In
  both cases the phone copy was saved first, and the next sign-in sync sends whatever the cloud lacks. With the memory cache
  (`?nopersist=1`, no IndexedDB, or `nbd-auth.js` failing to load) nothing is queued across a close.
- **A device on the old code still works.** It reads a whole page (the stamps are one more property it carries along) and its
  whole-page push still overwrites, as it always did. An updated device does not accept a field blanked that way: it keeps its
  typed value and sends it again.
- **A clear made on the old code stands** (review fix). The old code cannot say it cleared a field on purpose; its page claims
  the whole page at `mt`. That claim now beats a typed field with no stamp of its own, so un-ticking a floor or deleting text on
  a not-yet-updated phone no longer comes back. What is left: a field typed on an updated device (it has its own stamp) and then
  cleared on a device still on the old code does come back, because the merge cannot tell that clear from a page that never saw
  the text. The `?v=` bump below shortens that window.
- **Two devices that each start today's page** still get two pages for the day (page ids are `Date.now() + Math.random()`).
  Nothing is lost or overwritten; they are not folded into one. That is a decision for Joe.
- **Same field, both devices:** the later stamp stands on every device. One value is lost, as it must be.
- **Stamps collide** only when two devices stamp in the same millisecond. The save's own push then skips the page; the next
  pull merges and sends it.

## Tests

- `tests/ds-push-on-hide-2026-11-29.test.js`: hide and pagehide push, the 20 s limit, offline, one push at a time, no push before the first pull.
- `tests/ds-tab-guard-2026-11-29.test.js` with `tests/helpers/ds-tab-harness.js`: several windows over one shared `localStorage`,
  each running the real `ds-sync-logic.js`, the real page store cut out of `app.js`, and the real guard.
- `tests/ds-field-merge-2026-11-29.test.js`: tables for `mergePage`, `stampChanged` and `pushPatch`; whole devices against a model of
  Firestore's `set(merge)`, including a device on the old code and clocks an hour or a day apart; the real sync module for two
  devices sharing one cloud.
- `tests/helpers/ds-sync-harness.js` now models `set(merge)` as Firestore does (maps merged at every depth, arrays replaced, an
  empty map replaces the field), can hold a write, counts commits in flight, and can share one cloud between two devices.

Every new guard was checked by removing it and seeing a test fail.

A one-off check in real Chromium (two tabs of the real page over one `localStorage`, every request to another host aborted)
passed 15 of 15: the guard installs, a real `storage` event loads the other tab's save, a real collect stamps only the typed
field, a focused field is never redrawn, the save under it keeps the other tab's field, and both tabs settle. It is not a repo
suite: a Chromium suite needs its own `ci.yml` step, which was outside this lane.

`tests/ds-flow-batch-3-2026-11-09.test.js` gives its first `page.goto` 5 s. While other lanes were running on the same
laptop it timed out there (the 2026-11-14 note records the same on `main`); measured at that moment, the page took 7.8 to
21.6 s to reach `load` with the base commit's files and 9.7 to 14.8 s with this branch's. Run alone on the final commit once
the laptop was quieter, it passed (246 of 246).

## Review fixes (second agent of this lane, same day)

| Finding | Fix | Test |
|---|---|---|
| Blocking: opened with no signal, a save never reached the cloud until a reload. The first pull failed, its retry ran offline and armed nothing, the save turned the chip to "syncing", `pushSaved` returned because no pull had answered, and the `online` handler only retried a chip that said "failed". | `pushSaved` says not synced and arms the retry when no pull has answered and none is running (while the sign-in pull is still out it stays "syncing" and starts no second pull). `online` retries whenever the account is not synced yet. Coming back to the app retries a sync that never finished (a background page can miss `online`). | `ds-push-on-hide` section 6 |
| The chip said "syncing" for good when the sync was paused (another account's pages could not be cleared). | A save while paused starts no timer and leaves the chip on paused; `online` and coming back do not restart it. | `ds-push-on-hide` section 5 |
| A page deleted in one window came back from a second window that was still typing, after the cloud push had cleared `nbd_dsp_tomb`, and was then pushed as not deleted. | `ds-tab-guard.js` keeps `nbd_dsp_gone` (`{ id: ms }`, 90 days), written by wrapping `dsTombstone` and cleared by `dsRestoredMark(id, true)`. It only drops a page this window holds that the stored list no longer has. | `ds-tab-guard` section 2 |
| "Typed beats blank" undid clears made on a device still on the old code. | A typed field with no stamp of its own loses to a later whole-page claim, on either side. | `ds-field-merge` section 1 and 5b |

## Left for later

- `?v=` numbers for `ds-firebase-sync.js` and `ds-sync-logic.js` are still not bumped (asked for again in the review round, and
  still blocked the same way): `tests/ds-workout-installable-2026-11-16.test.js`
  requires the Workout page to load the same version, and `docs/pro/workout/index.html` belongs to another lane in this run. Bump
  both pages together at the join (`ds-sync-logic.js` 4 to 5, `ds-firebase-sync.js` 13 to 14). The files are served `must-revalidate` and the service worker fetches them network-first.
- The chip does not yet say what a merge replaced. `mergePage` knows (a field where both sides had typed different values); it
  is not reported.
- Pulling only what changed (audit big upgrade 7) is untouched: every pull still reads every page.
- `FLOORS` in `scripts/run-test-manifest.js` was left alone (three suites added; a stale floor only warns, and the line
  conflicts between parallel branches).

# Publishing stopped at the database rules again (2027-01-01)

## What happened

"Firebase deploy" run 53092661618 (d90e36d2ec, 12:09 AM ET) failed three times out of three at
**Deploy Firestore rules (pro)**:

```
✔ cloud.firestore: rules file firestore.rules compiled successfully
i firestore: uploading rules firestore.rules...
Error: Request to https://firebaserules.googleapis.com/v1/projects/nobigdeal-pro/releases had HTTP Error: 409,
Release projects/nobigdeal-pro/releases/cloud.firestore already exists.
```

- **Still shipped:** Hosting goes first, so new screens are live.
- **Did not ship:** rules, indexes, Storage rules and Cloud Functions, from every merge after 5e8f8f66fd
  (run 53088729380, the last good one).

## Cause (most likely; Google's own answer was not in the log)

The upload was well under the 262,144-byte source cap (181,615 bytes, see
[RULES-SIZE-CAP-DEPLOY-OUTAGE-2026-11-05](RULES-SIZE-CAP-DEPLOY-OUTAGE-2026-11-05.md)). Firestore has a second limit:
250 KB for the ruleset **after Google compiles it**, checked when the ruleset is switched on. The CLI updates the
release, and when that is refused it tries to create it instead, which fails with "409 already exists". The first
refusal, the real one, is only in its debug log.

| Commit | Words of code | Uploaded | Result |
|---|---|---|---|
| 5e8f8f66fd | 40,362 | 175,689 B | live |
| d90e36d2ec (adds #3961 and #3978) | 41,752 | 181,615 B | refused |

"Words" counts names, strings, numbers and signs, comments left out. Nothing outside Google measures the compiled size.

## Fix

- `scripts/strip-rules-comments.js` now also compacts the uploaded copy: 41,752 words become 36,919.
  - `allow ...: if false;` lines go (161), and the match blocks left empty (80). A path with no allow is refused just
    the same.
  - Expressions written out dozens of times become a call to one helper. Not in the shared functions, nor in the
    lead's and the invoice's own rule, which sit near the limit of 1,000 expressions per request.
  - The script undoes its helpers and compares before it writes, and refuses on any difference.
    `tests/rules-compact-2027-01-01.test.js` proves the same with a separate reader.
- The readable `firestore.rules` is unchanged.
- The emulator suites, in CI and in the deploy's own gate, now run on the uploaded copy.
- `--check` (the required Node syntax check job) fails at 40,362 words, the most that is known to go live.
- When the rules step fails for good, it prints the status and message lines of the CLI's debug log.

## If it comes back

Look at the message lines the step prints now. If it is the size, add a repeated expression to `HELPERS`, or shrink the
rules. Raise `MAX_WORDS` only after a bigger copy has gone live.

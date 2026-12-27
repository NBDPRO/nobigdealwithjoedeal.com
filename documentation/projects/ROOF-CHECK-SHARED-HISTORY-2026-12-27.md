# Roof Check: one storm history for every address

2026-12-27. Board J-078. Code: `functions/storm-history.js`, `functions/storm-report.js`,
`functions/integrations/hail-cron.js`. Test: `tests/roof-check-shared-history-2026-12-27.test.js`.

## What was slow

A new address on `/roof-check` took about 36 seconds, measured twice on the live site on
2026-12-27; the page gives up at 60. The feed cannot search by place, so each new address
downloaded five years of storm reports for all of Ohio, Kentucky and Indiana, then kept
only the ones within 30 miles.

Read from the feed the same day: about 40 MB in all, 5 to 10 seconds a year, and three of
the five years are over the feed's silent limit of 10,000, so they are read again in
halves. Reading the years side by side would save little: the feed answers
each one more slowly.

## What changed

- The five years are read once a day, at the start of the nightly hail check
  (`hailMatchCron`), and kept as one document, `public_cache/storm_history`. No new
  scheduled job.
- A new address is worked out from that copy. The last few days are still read live, at
  most every 10 minutes for everyone, and laid over it, so today's hail still shows.
- 24,556 hail, wind and tornado reports pack to about 390 KB. The limit is 1 MB, and a copy
  that would not fit is not saved.

## What keeps the count honest

- Only a complete read is kept. A lost, cut-off or nearly empty year leaves yesterday's copy.
- A copy more than two days old is not used. The lookup then reads the feed itself, as before.
- With the feed down, a new address now gets its history and the time it is good to, where
  it used to get "we couldn't check".
- The page's wording did not change.

## After it ships

The first lookup (or the next 10 AM ET hail check) fills the copy, so the first one still
takes the old time.

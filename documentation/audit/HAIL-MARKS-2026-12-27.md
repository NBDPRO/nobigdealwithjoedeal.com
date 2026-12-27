# Hail marks that were not hail (2026-12-27, board J-078)

**What happened.** The nightly hail check (`functions/integrations/hail-cron.js`) and the hail lookup behind storm proof (`functions/integrations/hail.js`) asked the storm report feed for "hail only, inside this box". The feed ignores both filters and sends every report of every kind in the country. The check kept the biggest number: a 136 mph wind gust in Vermont became "136 in hail" on 197 customers.

**Measured on the live CRM, read only.** 254 of 363 customers carry a mark. All 254 are bigger than 10 in (96 to 800), so none is a real hail size, and none agrees with a real hail report near that address. With the new check, no customer on the map has a hail report of 0.75 in or more within 3 miles in the past year. No customer has ever had a storm proof attached.

**The fix.** `functions/integrations/iem-hail.js` is the one reader for both. It asks by state (the filter the feed does honor), then checks kind, distance and size on every report. A feed that is down is an error, never "no hail". Guard: `tests/hail-real-reports-2026-12-27.test.js`.

**Clearing the old marks: not run, needs Joe's OK for that run.** The fix stops new wrong marks but does not remove old ones. `scripts/clear-wrong-hail-marks.js` removes the single field `hailHit` where the size is above 10 in. Nothing else on the customer changes, not even the last-changed date.

1. Wait until the fix is live, or the next night puts the marks back.
2. Dry run: `node scripts/clear-wrong-hail-marks.js --rest nobigdeal-pro --backup hail-backup.json` (writes only the backup file).
3. On Joe's OK: add `--apply --expect <the count it printed>`.
4. Undo: `--rollback hail-backup.json --apply` puts every old mark back, except where a newer one exists. Keep the backup file: it is the only undo.

**Also seen, not changed here.** `functions/storm-report.js` (the public Roof Check page) reads a year of OH, KY and IN in one request and assumes that stays under the feed's 10,000-report cap. The past year is over it: the one-request read returned 841 hail reports, the same year read in pieces 1,031. The newest year on that page can be missing reports.

**2026-12-27, later the same day.** Joe asked for that fix (draft PR). A full answer is now read again in halves, and a year that still cannot be read whole shows as incomplete on the page and is not kept. "Hail within 10 miles" is counted over every report instead of the newest 200. Guard: `tests/roof-check-full-year-2026-12-27.test.js`. Answers kept before it goes live are read again, not shown (Lincoln's review). The page calls them "storm reports", not "storm events": several reports can come from one storm.

**2026-12-27, 10:27 AM ET: cleared.** On Joe's OK, 257 of 257 wrong marks in NBD's own account are gone (254 on the board, 3 in the Deleted bin); none was a believable size, and a recount found 0 left. The undo file is in Joe's Cloud Shell, in `hail-2026-12-27/undo-257.json`. The daily check that ran after the fix went live added none.

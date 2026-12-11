# Service-worker kill switch (E4)

Two independent ways to disable the Pro service worker in an emergency.

## Per-user (instant)

Send the user a URL like:

```
https://nobigdealwithjoedeal.com/pro/dashboard.html?nosw=1
```

**Corrected 2026-09-14** — this doc used to give `/pro/?nosw=1`. That URL
never worked: `/pro/index.html` loads none of the SW-registering scripts
at all (an anonymous visitor has no SW to kill), and a signed-in visitor
is bounced to `/pro/dashboard.html` via `window.location.replace(...)`
(`pro-index-auth-redirect.module.js`), which drops the query string —
so the kill-switch check on the destination page never even saw it.

`?nosw=1` is now checked in all three places `/pro/sw.js` gets
registered from, so any of these also work:
`/pro/dashboard.html?nosw=1`, `/pro/customer.html?nosw=1`,
`/pro/login.html?nosw=1` (all three load `offline-manager.js`), or any of
the static "simple" pages that load `pages/sw-register.js` (leaderboard,
diagnostic). Dashboard is still the one to hand out by default — it's
where most users land.

That query string triggers an unregister + cache flush on first page load. No deploy needed.

## Site-wide (next-reload)

`docs/pro/nosw.txt` ships with the word `off` in it, so every page load finds
it (a 200, no 404 line in the console or Network tab; it used to be absent
and answered a red 404 on every load, 2026-12-11). To kill the service
worker for everyone, put a first word of `kill` in it and deploy. Every one
of the three registration sites above does a `GET /pro/nosw.txt` on every
page load and kills the SW only when the file starts with `kill`. It takes
effect on the user's next navigation, on every page.

```bash
echo "kill $(date)" > docs/pro/nosw.txt
firebase deploy --only hosting
```

To re-enable SW site-wide:

```bash
echo "off" > docs/pro/nosw.txt
firebase deploy --only hosting
```

After redeploy the file no longer starts with `kill` and the bootstrap resumes normal SW registration.

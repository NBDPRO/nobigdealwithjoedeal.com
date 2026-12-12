# CI apt sources fault, 2026-12-10

Browser jobs that died installing Playwright because apt on the runner could not
see the Ubuntu archive, and the guard step added for it
(`scripts/ci-apt-ready.sh`, step "Make sure apt can see the Ubuntu archive").

## What failed

On 2026-12-10 five jobs on three unrelated pull requests failed in the step that
runs `npx playwright install --with-deps chromium` (or `webkit`). The check names
among them:

- Authed E2E (emulators, @shard1)
- Authed E2E (emulators, @engines)
- Public-surface E2E (hosting emulator)
- Public-surface E2E (mobile WebKit)

The step printed dozens of lines like `E: Unable to locate package fonts-unifont`,
`E: Package 'fonts-freefont-ttf' has no installation candidate` and
`E: Package 'libgtk-4-1' has no installation candidate` (7 such lines for the
Chromium set, 28 for WebKit). None of it came from the pull requests.

## Evidence (from the job logs)

The `apt-get update` that Playwright runs has two shapes on the same image
(ubuntu-26.04, version 20261207.23.1), the same day:

- **Failing runners:** four lines, all from `packages.microsoft.com`
  (`resolute InRelease` plus three `Packages` files), `Fetched 401 kB`. No error,
  no `Hit:`, no `Ign:`, nothing from Ubuntu.
- **Passing runners:** starts with `Get:1 file:/etc/apt/apt-mirrors.txt Mirrorlist [152 B]`,
  then reads `resolute`, `resolute-updates`, `resolute-backports` and
  `resolute-security` from an Ubuntu mirror (`us-east-1.ec2.archive.ubuntu.com`),
  about 4.9 MB. `fonts-freefont-ttf` then installs from `resolute/main`.

So some runner instances come up with apt unable to see the Ubuntu archive at all,
and every Ubuntu package "cannot be located" after that. Re-running is slow, and the
re-run API answered HTTP 500 more than once that day.

## What the guard does

`scripts/ci-apt-ready.sh` runs immediately before every step that installs Playwright
with system dependencies: nine in `.github/workflows/ci.yml` (including
visual-brand-tokens, whose `npm run install:browsers` is `playwright install chromium --with-deps`)
and one in `.github/workflows/e2e-shard23-nightly.yml`.

1. `sudo apt-get update`, up to three tries, 5 s apart, each capped at 60 s
   by `timeout` (worst case for both phases is about 6.5 min, inside the
   smallest guarded job's 10-minute cap). apt's output is read with
   `LC_ALL=C`, because apt translates labels such as `Candidate:`.
2. Healthy means both: `apt-cache policy` lists an origin `o=Ubuntu`, and the canary
   `fonts-freefont-ttf` has an installation candidate. Both were false in every
   failing log and true on the passing runner.
3. Healthy: one line, nothing changed, exit 0. This is the normal case.
4. Not healthy: a `::warning::` annotation, the apt state (below), then ONE file
   `/etc/apt/sources.list.d/zz-ci-ubuntu-fallback.sources`:
   `Types: deb`, `URIs: http://archive.ubuntu.com/ubuntu/`,
   `Suites: <codename> <codename>-updates <codename>-security` (codename from
   `/etc/os-release`), `Components: main universe restricted multiverse`,
   `Signed-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg`. Then update again and
   re-check.
5. Still not healthy: an `::error::` annotation saying the runner has no usable Ubuntu
   apt sources (a runner fault, not the pull request), exit 1. The job fails in this
   step with that reason instead of in the install step with fifty
   "Unable to locate package" lines.

It never uses `apt-key`, never turns off signature checks, never adds a third-party
repository. `tests/ci-apt-ready-2026-12-10.test.js` runs the real script with fake
`apt-get` / `apt-cache` / `sudo` / `id` / `sleep` on PATH (healthy, fixed by the
fallback, still broken, transient update failure, already root) and checks that every
system-deps install step in both workflows is immediately preceded by the guard.

## What is still unknown

- Why those runners' apt did not read the Ubuntu sources. Nobody has seen `/etc/apt`
  on a bad runner. It could be a missing or empty `ubuntu.sources`, an unreadable
  `apt-mirrors.txt`, or something else. It is on the runner side.
- Whether the fallback source actually fixes a bad runner. It is untested on a real
  one; it may not (for example if the network to the Ubuntu archive is the problem,
  or the keyring is missing). If it does not, the job still fails, now loudly and
  with the state printed.

## Reading the diagnostics next time

Search the job log for `ci-apt-ready`. On a bad runner the step prints a `::warning::`
and a collapsed group "apt state on this runner (ci-apt-ready diagnostics)" with:

- `ls -la /etc/apt` and `ls -la /etc/apt/sources.list.d`: is `ubuntu.sources` there,
  is it empty, who owns it.
- the contents of `sources.list`, every `*.list` and `*.sources`, and
  `apt-mirrors.txt`: does an Ubuntu stanza exist, does its `URIs:` point at
  `mirror+file:/etc/apt/apt-mirrors.txt`, is that file empty.
- whether the keyring file exists.
- the last `apt-get update` output and the head of `apt-cache policy`: which origins
  apt actually loaded.

Then one of two endings: "the fallback source worked" (exit 0; note what the state
showed and correct the Unknown section above), or the `::error::` line (exit 1; the
same state plus the update output after the fallback). Either way, add what it showed
to this note.

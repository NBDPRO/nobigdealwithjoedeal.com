#!/usr/bin/env bash
# scripts/ci-apt-ready.sh: make sure apt can see the Ubuntu archive before a
# `playwright install --with-deps` step (added 2026-12-10).
#
# Why: on 2026-12-10 five browser jobs on three unrelated PRs died in the
# Playwright install step with dozens of "E: Unable to locate package ..."
# lines. On those runners `apt-get update` fetched only packages.microsoft.com
# and nothing from the Ubuntu archive, with no error. Passing jobs on the same
# image read /etc/apt/apt-mirrors.txt and an Ubuntu mirror. The runner-side
# cause is unknown; see documentation/audit/CI-APT-SOURCES-2026-12-10.md.
#
# What it does:
#   1. sudo apt-get update (three tries, 5 s apart, for transient network errors;
#      each try capped at 60 s by `timeout`, so a black-holed mirror cannot eat
#      a 10-minute job before the readable ::error:: below is printed)
#   2. healthy = `apt-cache policy` lists an origin o=Ubuntu AND the canary
#      fonts-freefont-ttf (Ubuntu main; Playwright installs it) has a candidate.
#      Both were false in every failing log and true on the passing runners.
#   3. healthy: print one line, change nothing, exit 0.
#   4. not healthy: ::warning::, print the apt state (so the next occurrence
#      tells us what a bad runner looks like), write ONE deb822 file
#      sources.list.d/zz-ci-ubuntu-fallback.sources for the running release
#      (archive.ubuntu.com, signed by the Ubuntu archive keyring), update again,
#      re-check.
#   5. still not healthy: ::error:: (a runner fault, not the pull request), exit 1.
# Never apt-key, never a trust override, never a third-party repository.
# apt's output is parsed in the C locale: apt translates labels like "Candidate:".
#
# Overrides (for tests; the defaults are the real paths):
#   CI_APT_DIR      apt configuration directory   (default /etc/apt)
#   CI_OS_RELEASE   os-release file for the codename (default /etc/os-release)
# Every command (apt-get, apt-cache, sudo, id, tee, sleep, ...) is resolved
# through PATH, so a test puts fakes first on PATH. There are no test flags.
# Tested by tests/ci-apt-ready-2026-12-10.test.js.
set -euo pipefail
export LC_ALL=C LANGUAGE=

APT_DIR="${CI_APT_DIR:-/etc/apt}"
OS_RELEASE="${CI_OS_RELEASE:-/etc/os-release}"
CANARY="fonts-freefont-ttf"
KEYRING="/usr/share/keyrings/ubuntu-archive-keyring.gpg"
FALLBACK="$APT_DIR/sources.list.d/zz-ci-ubuntu-fallback.sources"
UPDATE_TIMEOUT=60
UPDATE_LOG=""
CANDIDATE=""

as_root() {
  if [ "$(id -u)" = "0" ]; then "$@"; else sudo "$@"; fi
}

# apt-get update with retries. Keeps the last attempt's output in UPDATE_LOG
# (printed only on the unhealthy path). Never aborts the script on its own.
apt_update() {
  local try
  for try in 1 2 3; do
    if UPDATE_LOG="$(as_root timeout "$UPDATE_TIMEOUT" apt-get -q update 2>&1)"; then
      return 0
    fi
    echo "ci-apt-ready: apt-get update failed or ran past ${UPDATE_TIMEOUT}s (attempt $try of 3)"
    if [ "$try" -lt 3 ]; then sleep 5; fi
  done
  return 1
}

apt_sees_ubuntu() {
  local policy
  policy="$(apt-cache policy 2>/dev/null || true)"
  case "$policy" in
    *"o=Ubuntu,"*) ;;
    *) CANDIDATE=""; return 1 ;;
  esac
  CANDIDATE="$(apt-cache policy "$CANARY" 2>/dev/null | awk '$1 == "Candidate:" { print $2; exit }' || true)"
  [ -n "$CANDIDATE" ] && [ "$CANDIDATE" != "(none)" ]
}

print_state() {
  local f
  echo "::group::apt state on this runner (ci-apt-ready diagnostics)"
  echo "----- ls -la $APT_DIR"
  ls -la "$APT_DIR" 2>&1 || true
  echo "----- ls -la $APT_DIR/sources.list.d"
  ls -la "$APT_DIR/sources.list.d" 2>&1 || true
  for f in "$APT_DIR/sources.list" "$APT_DIR"/sources.list.d/*.list "$APT_DIR"/sources.list.d/*.sources "$APT_DIR/apt-mirrors.txt"; do
    [ -f "$f" ] || continue
    echo "----- $f"
    cat "$f" 2>&1 || true
  done
  echo "----- keyring $KEYRING"
  ls -la "$KEYRING" 2>&1 || true
  echo "----- last apt-get update output"
  printf '%s\n' "$UPDATE_LOG"
  echo "----- apt-cache policy (head)"
  apt-cache policy 2>&1 | head -n 40 || true
  echo "----- apt-cache policy $CANARY"
  apt-cache policy "$CANARY" 2>&1 || true
  echo "::endgroup::"
}

codename() {
  local c
  c="$(awk -F= '$1 == "VERSION_CODENAME" { gsub(/"/, "", $2); print $2; exit }' "$OS_RELEASE" 2>/dev/null || true)"
  if [ -z "$c" ]; then
    c="$(awk -F= '$1 == "UBUNTU_CODENAME" { gsub(/"/, "", $2); print $2; exit }' "$OS_RELEASE" 2>/dev/null || true)"
  fi
  case "$c" in
    ''|*[!a-z]*) return 1 ;;
  esac
  printf '%s\n' "$c"
}

apt_update || true
if apt_sees_ubuntu; then
  echo "ci-apt-ready: apt sees the Ubuntu archive ($CANARY candidate $CANDIDATE); nothing to do."
  exit 0
fi

echo "::warning::apt on this runner cannot see the Ubuntu archive (no o=Ubuntu origin, or no candidate for $CANARY). This is a runner fault, not the pull request. Printing the apt state, then adding a fallback archive.ubuntu.com source."
print_state

if ! CODENAME="$(codename)"; then
  echo "::error::This runner has no usable Ubuntu apt sources and no release codename in $OS_RELEASE, so no fallback could be written. This is a runner fault, not the pull request: re-run the job."
  exit 1
fi

printf '%s\n' \
  "# Written by scripts/ci-apt-ready.sh because apt could not see the Ubuntu archive." \
  "Types: deb" \
  "URIs: http://archive.ubuntu.com/ubuntu/" \
  "Suites: $CODENAME $CODENAME-updates $CODENAME-security" \
  "Components: main universe restricted multiverse" \
  "Signed-By: $KEYRING" \
  | as_root tee "$FALLBACK" > /dev/null
echo "ci-apt-ready: wrote $FALLBACK for $CODENAME; running apt-get update again."

apt_update || true
if apt_sees_ubuntu; then
  echo "ci-apt-ready: the fallback source worked; apt now sees the Ubuntu archive ($CANARY candidate $CANDIDATE)."
  exit 0
fi

echo "----- apt-get update output after the fallback"
printf '%s\n' "$UPDATE_LOG"
echo "----- apt-cache policy after the fallback (head)"
apt-cache policy 2>&1 | head -n 40 || true
echo "::error::This runner has no usable Ubuntu apt sources, even after adding $FALLBACK, so 'playwright install --with-deps' cannot install its system packages. This is a runner fault, not the pull request: re-run the job. The apt state is printed above."
exit 1

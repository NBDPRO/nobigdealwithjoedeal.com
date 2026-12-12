/**
 * scripts/ci-apt-ready.sh: the apt guard in front of every
 * `playwright install --with-deps` (2026-12-10).
 *
 * On 2026-12-10 five browser jobs on three unrelated PRs died in the Playwright
 * install step with dozens of "E: Unable to locate package fonts-unifont" lines.
 * On those runners `apt-get update` fetched only packages.microsoft.com (four
 * lines, 401 kB) and nothing from the Ubuntu archive; passing jobs on the same
 * image started with "Get:1 file:/etc/apt/apt-mirrors.txt Mirrorlist" and read
 * resolute, -updates, -backports and -security from an Ubuntu mirror.
 * documentation/audit/CI-APT-SOURCES-2026-12-10.md has the evidence.
 *
 * This suite runs the REAL script with fake apt-get / apt-cache / sudo / id /
 * sleep on PATH and a temp directory standing in for /etc/apt (CI_APT_DIR) and
 * /etc/os-release (CI_OS_RELEASE). Nothing here touches the machine's apt.
 *
 *   1. healthy runner: exit 0, one line, nothing written, apt-get update ran
 *   2. archive missing, fallback fixes it: ::warning::, diagnostics, the
 *      fallback deb822 file for the running codename, exit 0
 *   3. archive missing and still missing: ::error:: naming a runner fault, exit 1
 *   4. a transient failing first apt-get update that succeeds on retry: exit 0
 *   5. already root: works without sudo
 *   5b. each half of the health check trips on its own: a canary candidate
 *       from dpkg status with no o=Ubuntu origin (real apt does that for an
 *       installed package), and o=Ubuntu with no candidate for the canary
 *   5c. a translated locale on a healthy runner is still healthy (apt
 *       translates "Candidate:"; the script must parse apt in the C locale)
 *   5d. a hanging apt-get update is cut off by `timeout` and retried, and the
 *       worst case stays under the smallest guarded job cap (10 min)
 *   6. every `playwright install --with-deps` step (and `npm run
 *      install:browsers` while that script uses --with-deps) in ci.yml and
 *      e2e-shard23-nightly.yml is immediately preceded in its job by the guard
 *      step, after the checkout. A line scan, not the yaml package: the
 *      unit-suite-manifest job installs only functions/ deps.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const SCRIPT = path.join(ROOT, 'scripts', 'ci-apt-ready.sh');
const GUARD_NAME = 'Make sure apt can see the Ubuntu archive';
const FALLBACK = 'zz-ci-ubuntu-fallback.sources';

let pass = 0, fail = 0;
function ok(label, cond, detail) {
  if (cond) { pass++; console.log('  ok  ' + label); }
  else { fail++; console.log('  FAIL ' + label + (detail ? '  [' + String(detail).slice(0, 600) + ']' : '')); }
}

// ── fakes ────────────────────────────────────────────────────────────────
// FAKE_SCENARIO: healthy | fixable | broken | transient | hang | dpkg-only | no-canary
// The fake apt-get logs each call and, on `update`, records whether the
// fallback file existed at that moment (the fix only counts once apt re-read
// its sources). The fake apt-cache answers like a healthy runner when the
// scenario is healthy/transient, or fixable after an update saw the fallback;
// otherwise like the failing logs: only the Microsoft origin, no candidate.
const FAKES = {
  'apt-get': `#!/usr/bin/env bash
echo "apt-get $*" >> "$FAKE_LOG"
case " $* " in *" update "*) ;; *) exit 0 ;; esac
n=$(( $(cat "$FAKE_STATE/updates" 2>/dev/null || echo 0) + 1 ))
echo "$n" > "$FAKE_STATE/updates"
if [ "$FAKE_SCENARIO" = hang ] && [ "$n" = 1 ]; then exec /bin/sleep 30; fi
if [ "$FAKE_SCENARIO" = transient ] && [ "$n" = 1 ]; then
  echo "E: Failed to fetch http://archive.ubuntu.com/ubuntu/dists/resolute/InRelease  Temporary failure resolving" >&2
  exit 100
fi
if [ -f "$CI_APT_DIR/sources.list.d/${FALLBACK}" ]; then touch "$FAKE_STATE/saw-fallback"; fi
echo "Get:1 https://packages.microsoft.com/ubuntu/26.04/prod resolute InRelease [3964 B]"
exit 0
`,
  'apt-cache': `#!/usr/bin/env bash
echo "apt-cache $*" >> "$FAKE_LOG"
# origin: an o=Ubuntu release line; cand: a candidate for the canary. They
# move together except in dpkg-only (installed package: dpkg status supplies a
# candidate, as real apt 2.8 does with no list files) and no-canary.
origin=0; cand=0; inst="(none)"
case "$FAKE_SCENARIO" in
  healthy|transient|hang) origin=1; cand=1 ;;
  fixable) if [ -f "$FAKE_STATE/saw-fallback" ]; then origin=1; cand=1; fi ;;
  dpkg-only) cand=1; inst="20211204+svn4273-2" ;;
  no-canary) origin=1 ;;
esac
# gettext: LC_ALL=C wins and LANGUAGE is then ignored; otherwise a German
# locale gets apt's German label for "Candidate:".
label="Candidate:"
loc="\${LC_ALL:-\${LC_MESSAGES:-\${LANG:-}}}"
case "$loc" in C|C.*|POSIX) ;; *) case "\${LANGUAGE:-}:$loc" in *de*) label="Installationskandidat:" ;; esac ;; esac
if [ "$1" = policy ] && [ -z "\${2:-}" ]; then
  echo "Package files:"
  echo " 100 /var/lib/dpkg/status"
  echo "     release a=now"
  echo " 500 https://packages.microsoft.com/ubuntu/26.04/prod resolute/main amd64 Packages"
  echo "     release o=microsoft-ubuntu-resolute-prod resolute,a=resolute,n=resolute,l=microsoft-ubuntu-resolute-prod resolute,c=main,b=amd64"
  if [ "$origin" = 1 ]; then
    echo " 500 http://archive.ubuntu.com/ubuntu resolute/main amd64 Packages"
    echo "     release v=26.04,o=Ubuntu,a=resolute,n=resolute,l=Ubuntu,c=main,b=amd64"
  fi
  exit 0
fi
if [ "$1" = policy ]; then
  echo "$2:"
  echo "  Installed: $inst"
  if [ "$cand" = 1 ]; then echo "  $label 20211204+svn4273-4build1"; else echo "  $label (none)"; fi
  exit 0
fi
exit 0
`,
  sudo: `#!/usr/bin/env bash
echo "sudo $*" >> "$FAKE_LOG"
if [ "\${FAKE_NO_SUDO:-}" = 1 ]; then echo "sudo: must not be needed as root" >&2; exit 1; fi
exec "$@"
`,
  id: `#!/usr/bin/env bash
if [ "$1" = -u ]; then echo "\${FAKE_UID:-1001}"; exit 0; fi
exec /usr/bin/id "$@"
`,
  sleep: `#!/usr/bin/env bash
echo "sleep $*" >> "$FAKE_LOG"
`,
  // Logs the requested limit, then runs the real timeout with 2 s so a hang
  // scenario finishes quickly.
  timeout: `#!/usr/bin/env bash
echo "timeout $*" >> "$FAKE_LOG"
shift
exec "$FAKE_REAL_TIMEOUT" 2 "$@"
`,
};

const REAL_TIMEOUT = ['/usr/bin/timeout', '/bin/timeout'].find((p) => fs.existsSync(p)) || 'timeout';

function runGuard(scenario, extraEnv) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-apt-ready-'));
  const bin = path.join(tmp, 'bin');
  const apt = path.join(tmp, 'etc-apt');
  const state = path.join(tmp, 'state');
  for (const d of [bin, path.join(apt, 'sources.list.d'), state]) fs.mkdirSync(d, { recursive: true });
  for (const [name, body] of Object.entries(FAKES)) {
    fs.writeFileSync(path.join(bin, name), body, { mode: 0o755 });
  }
  // The shape of a bad runner as far as the logs show it: a Microsoft list and
  // the mirror list file, and no Ubuntu source apt reads.
  fs.writeFileSync(path.join(apt, 'sources.list.d', 'microsoft-prod.list'),
    'deb [arch=amd64,arm64,armhf] https://packages.microsoft.com/ubuntu/26.04/prod resolute main # SENTINEL-MS-LIST\n');
  fs.writeFileSync(path.join(apt, 'apt-mirrors.txt'), 'http://azure.archive.ubuntu.com/ubuntu/\tpriority:1 # SENTINEL-MIRRORS\n');
  fs.writeFileSync(path.join(apt, 'sources.list'), '# SENTINEL-SOURCES-LIST\n');
  const osRelease = path.join(tmp, 'os-release');
  fs.writeFileSync(osRelease, 'PRETTY_NAME="Ubuntu 26.04 LTS"\nNAME="Ubuntu"\nVERSION_ID="26.04"\nVERSION_CODENAME=resolute\nUBUNTU_CODENAME=resolute\n');
  const log = path.join(tmp, 'calls.log');
  fs.writeFileSync(log, '');
  const env = Object.assign({}, process.env, {
    PATH: bin + path.delimiter + process.env.PATH,
    CI_APT_DIR: apt, CI_OS_RELEASE: osRelease,
    FAKE_SCENARIO: scenario, FAKE_LOG: log, FAKE_STATE: state, FAKE_REAL_TIMEOUT: REAL_TIMEOUT,
  }, extraEnv || {});
  const r = spawnSync('bash', [SCRIPT], { env, encoding: 'utf8', timeout: 20000 });
  const calls = fs.readFileSync(log, 'utf8').split('\n').filter(Boolean);
  const fb = path.join(apt, 'sources.list.d', FALLBACK);
  const fallback = fs.existsSync(fb) ? deb822(fs.readFileSync(fb, 'utf8')) : null;
  fs.rmSync(tmp, { recursive: true, force: true });
  return { code: r.status, out: (r.stdout || '') + (r.stderr || ''), stdout: r.stdout || '', calls, fallback };
}

// deb822 stanza -> { Field: value }, comment lines skipped.
function deb822(text) {
  const o = {};
  for (const ln of text.split('\n')) {
    if (!ln || ln.startsWith('#')) continue;
    const i = ln.indexOf(':');
    if (i > 0) o[ln.slice(0, i).trim()] = ln.slice(i + 1).trim();
  }
  return o;
}
const updates = (calls) => calls.filter((c) => c.startsWith('apt-get') && c.split(' ').includes('update')).length;
// `timeout <secs> apt-get ... update` calls -> [secs, ...]
const updateLimits = (calls) => calls.filter((c) => /^timeout \S+ apt-get .*\bupdate\b/.test(c)).map((c) => Number(c.split(' ')[1]));
const lines = (s) => s.split('\n').filter((l) => l.trim() !== '');

ok('scripts/ci-apt-ready.sh exists', fs.existsSync(SCRIPT));

if (fs.existsSync(SCRIPT)) {
  console.log('\n1. HEALTHY RUNNER');
  const h = runGuard('healthy');
  ok('exits 0', h.code === 0, h.out);
  ok('ran apt-get update (through sudo when not root)', updates(h.calls) === 1 && h.calls.some((c) => c.startsWith('sudo ') && / apt-get -q update$/.test(c)), h.calls.join(' | '));
  ok('writes no fallback file', h.fallback === null);
  ok('prints exactly one line', lines(h.out).length === 1, h.out);
  ok('no ::warning:: or ::error::', !h.out.includes('::warning::') && !h.out.includes('::error::'), h.out);

  console.log('\n2. ARCHIVE MISSING, FALLBACK FIXES IT');
  const f = runGuard('fixable');
  ok('exits 0', f.code === 0, f.out);
  ok('prints a ::warning:: line', lines(f.stdout).some((l) => l.startsWith('::warning::')), f.out);
  ok('diagnostics list the apt directory and sources.list.d', f.out.includes('microsoft-prod.list') && f.out.includes('apt-mirrors.txt'), f.out);
  ok('diagnostics print each sources file and the mirror list', ['SENTINEL-MS-LIST', 'SENTINEL-MIRRORS', 'SENTINEL-SOURCES-LIST'].every((s) => f.out.includes(s)), f.out);
  ok('diagnostics print apt-cache policy', f.out.includes('o=microsoft-ubuntu-resolute-prod'), f.out);
  ok('writes the fallback file', f.fallback !== null);
  const fb = f.fallback || {};
  ok('fallback: Types deb', fb.Types === 'deb', JSON.stringify(fb));
  ok('fallback: the Ubuntu archive', fb.URIs === 'http://archive.ubuntu.com/ubuntu/', fb.URIs);
  ok('fallback: suites for the running codename', fb.Suites === 'resolute resolute-updates resolute-security', fb.Suites);
  ok('fallback: all four components', fb.Components === 'main universe restricted multiverse', fb.Components);
  ok('fallback: signed by the Ubuntu archive keyring', fb['Signed-By'] === '/usr/share/keyrings/ubuntu-archive-keyring.gpg', fb['Signed-By']);
  ok('fallback: no trust overrides', !('Trusted' in fb) && !('Allow-Insecure' in fb) && !('Allow-Weak' in fb), JSON.stringify(fb));
  ok('runs apt-get update again after writing it', updates(f.calls) === 2, f.calls.join(' | '));
  ok('no ::error::', !f.out.includes('::error::'), f.out);

  console.log('\n3. ARCHIVE MISSING AND STILL MISSING');
  const b = runGuard('broken');
  ok('exits non-zero', b.code !== 0 && b.code !== null, String(b.code));
  const err = lines(b.stdout).find((l) => l.startsWith('::error::')) || '';
  ok('prints an ::error:: line', err !== '', b.out);
  ok('the error says it is a runner fault, not the pull request', /runner/i.test(err) && /not .*pull request/i.test(err), err);
  ok('tried the fallback first', b.fallback !== null && updates(b.calls) === 2, b.calls.join(' | '));

  console.log('\n4. TRANSIENT apt-get update FAILURE');
  const t = runGuard('transient');
  ok('exits 0', t.code === 0, t.out);
  ok('retried apt-get update once', updates(t.calls) === 2, t.calls.join(' | '));
  ok('paused between tries', t.calls.some((c) => c.startsWith('sleep ')), t.calls.join(' | '));
  ok('writes no fallback file', t.fallback === null);

  console.log('\n5. ALREADY ROOT');
  const r = runGuard('fixable', { FAKE_UID: '0', FAKE_NO_SUDO: '1' });
  ok('exits 0 without calling sudo', r.code === 0 && !r.calls.some((c) => c.startsWith('sudo ')), r.out + ' ' + r.calls.join(' | '));
  ok('still writes the fallback file', r.fallback !== null && r.fallback.Suites === 'resolute resolute-updates resolute-security');

  console.log('\n5b. EACH HALF OF THE HEALTH CHECK TRIPS ON ITS OWN');
  const d = runGuard('dpkg-only');
  ok('canary candidate from dpkg status but no o=Ubuntu origin: not healthy (::warning::, fallback tried)', lines(d.stdout).some((l) => l.startsWith('::warning::')) && d.fallback !== null, d.out);
  ok('... and still not healthy after it: ::error::, exit non-zero', d.code !== 0 && lines(d.stdout).some((l) => l.startsWith('::error::')), d.out);
  const n = runGuard('no-canary');
  ok('o=Ubuntu origin but no candidate for the canary: not healthy (::warning::, fallback tried)', lines(n.stdout).some((l) => l.startsWith('::warning::')) && n.fallback !== null, n.out);
  ok('... and still not healthy after it: ::error::, exit non-zero', n.code !== 0 && lines(n.stdout).some((l) => l.startsWith('::error::')), n.out);

  console.log('\n5c. TRANSLATED LOCALE ON A HEALTHY RUNNER');
  const g = runGuard('healthy', { LANG: 'de_DE.UTF-8', LANGUAGE: 'de', LC_MESSAGES: 'de_DE.UTF-8', LC_ALL: '' });
  ok('still healthy: exit 0, one line, no fallback', g.code === 0 && lines(g.out).length === 1 && g.fallback === null, g.out);

  console.log('\n5d. A HANGING apt-get update');
  const k = runGuard('hang');
  ok('every apt-get update runs under timeout', updateLimits(k.calls).length === updates(k.calls) && updates(k.calls) > 0, k.calls.join(' | '));
  ok('the hung try is cut off and retried: exit 0, no fallback', k.code === 0 && updates(k.calls) === 2 && k.fallback === null, k.out + ' ' + k.calls.join(' | '));
  const lim = Math.max(...updateLimits(k.calls), 0);
  ok('worst case (2 phases x 3 tries x limit + 4 x 5 s pauses) fits the smallest guarded job cap, 10 min', lim > 0 && 6 * lim + 20 < 600, String(lim));
}

// ── 6. the workflows ─────────────────────────────────────────────────────
// Split a workflow into jobs -> steps. Each step is { name, uses, cmd } where
// cmd is its non-comment lines joined. Indentation-driven: a job key sits two
// spaces under `jobs:`, a step starts with `- ` at its job's first step indent.
function jobSteps(yml) {
  const out = {};
  let job = null, inJobs = false, stepIndent = -1, cur = null;
  for (const raw of yml.replace(/\r/g, '').split('\n')) {
    if (raw.startsWith('jobs:')) { inJobs = true; continue; }
    if (!inJobs) continue;
    const jm = /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(raw);
    if (jm) { job = jm[1]; out[job] = []; stepIndent = -1; cur = null; continue; }
    if (!job || raw.trim() === '' || raw.trim().startsWith('#')) continue;
    const ind = raw.length - raw.trimStart().length;
    if (/^\s*steps:\s*$/.test(raw)) { stepIndent = -2; continue; }
    if (stepIndent === -2 && raw.trimStart().startsWith('- ')) stepIndent = ind;
    if (stepIndent < 0) continue;
    if (ind < stepIndent) { stepIndent = -1; cur = null; continue; }
    const body = ind === stepIndent && raw.trimStart().startsWith('- ') ? raw.trimStart().slice(2) : raw.trim();
    if (ind === stepIndent && raw.trimStart().startsWith('- ')) { cur = { name: '', uses: '', cmd: '' }; out[job].push(cur); }
    const nm = /^name:\s*(.+)$/.exec(body);
    if (nm && !cur.name && ind <= stepIndent + 2) cur.name = nm[1].trim();
    const us = /^uses:\s*(\S+)/.exec(body);
    if (us) cur.uses = us[1];
    cur.cmd += body + '\n';
  }
  return out;
}

const visualPkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'visual', 'package.json'), 'utf8'));
const browsersScriptHasDeps = String((visualPkg.scripts || {})['install:browsers'] || '').split(/\s+/).includes('--with-deps');
const installsSystemDeps = (cmd) => cmd.split('\n').some((l) => {
  const w = l.trim().split(/\s+/);
  const pw = w.indexOf('playwright');
  if (pw >= 0 && w[pw + 1] === 'install' && w.includes('--with-deps')) return true;
  return browsersScriptHasDeps && w[0] === 'npm' && w[1] === 'run' && w[2] === 'install:browsers';
});

console.log('\n6. WORKFLOWS: THE GUARD PRECEDES EVERY SYSTEM-DEPS INSTALL');
ok('tests/visual install:browsers is still read (uses --with-deps today)', browsersScriptHasDeps);
let sites = 0;
for (const wf of ['ci.yml', 'e2e-shard23-nightly.yml']) {
  const steps = jobSteps(fs.readFileSync(path.join(ROOT, '.github', 'workflows', wf), 'utf8'));
  for (const [job, list] of Object.entries(steps)) {
    list.forEach((s, i) => {
      if (!installsSystemDeps(s.cmd)) return;
      sites++;
      const prev = list[i - 1] || {};
      const where = wf + ' ' + job + ' "' + s.name + '"';
      ok(where + ': the step before is the guard', prev.name === GUARD_NAME && prev.cmd.split(/\s+/).includes('scripts/ci-apt-ready.sh'), prev.name);
      ok(where + ': checkout happens before the guard', list.slice(0, Math.max(0, i - 1)).some((p) => p.uses.startsWith('actions/checkout@')));
    });
    list.forEach((s, i) => {
      if (s.name !== GUARD_NAME) return;
      ok(wf + ' ' + job + ': each guard step is followed by an install', !!list[i + 1] && installsSystemDeps(list[i + 1].cmd), (list[i + 1] || {}).name);
    });
  }
}
// 9 in ci.yml (six authed/public/webkit/qc/visual jobs, the shard matrix once) + 1 nightly.
ok('found every install site (>= 10), so the scan is not vacuous', sites >= 10, String(sites));

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);

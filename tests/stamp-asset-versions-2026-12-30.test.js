/**
 * tests/stamp-asset-versions-2026-12-30.test.js: the deploy works out every ?v= from what the file says
 * (scripts/stamp-asset-versions.js), so no pull request raises one by hand.
 *
 * Behaviour on a small made-up site: a changed file, and everything that loads it, gets a new version and
 * nothing else does; the committed number does not matter; files that load each other work; nothing but the
 * version changes in a file; an error writes nothing; the backup puts every byte back. Then the real tree,
 * and the order of the steps in the deploy and in the browser job that walks the shipped build.
 *
 * Zero deps. Run: node tests/stamp-asset-versions-2026-12-30.test.js
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const K = require('./lib/src-kit');
const S = require('../scripts/stamp-asset-versions.js');
const { ok, section, done } = K.suite('ASSET VERSIONS worked out at deploy time');

const SCRIPT = path.join(K.ROOT, 'scripts/stamp-asset-versions.js');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'nbd-stamp-'));
process.on('exit', () => fs.rmSync(TMP, { recursive: true, force: true }));

const SITE = {
  'scripts/minify-shipped.js': 'minifier 1\n',
  'docs/index.html': '<link rel="stylesheet" href="/assets/css/site.css?v=4"><img src="/assets/images/a.svg?v=2">\n',
  'docs/assets/css/site.css': '@import url("/assets/css/base.css?v=1");\nbody{}\n',
  'docs/assets/css/base.css': 'a{}\n',
  'docs/pro/dashboard.html': '\uFEFF<script defer src="js/loader.js?v=9"></script>\r\n<script defer src="js/alone.js?v=3"></script>\r\n<script src="https://cdn.example/x.js?v=1"></script>\r\n<p>caf\u00e9</p>',
  'docs/pro/customer.html': '<script defer src="/pro/js/loader.js?v=9"></script><script src="js/gone.js?v=1"></script>',
  'docs/pro/js/loader.js': "var B = ['js/lazy.js?v=7', `css/lazy.css?v=2`];\nvar V = '3';\nvar R = '/pro/js/late.js?v=' + V;\n",
  'docs/pro/js/lazy.js': "import('./pair.js?v=1');\n",
  'docs/pro/js/pair.js': "import('./lazy.js?v=7');\n",
  'docs/pro/js/late.js': 'late\n',
  'docs/pro/js/alone.js': 'alone\n',
  'docs/pro/css/lazy.css': 'b{}\n',
  'docs/pro/sw.js': "var OLD = 'js/loader.js?v=9';\n",
};
let n = 0;
function site(changes) {
  const root = path.join(TMP, 's' + (++n));
  for (const [f, t] of Object.entries({ ...SITE, ...changes })) {
    fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    fs.writeFileSync(path.join(root, f), t);
  }
  return root;
}
const versions = (changes) => S.plan(site(changes)).version;
const changed = (changes) => { const a = versions({}), b = versions(changes); return Object.keys(b).filter((k) => a[k] !== b[k]).sort().join(' '); };
const read = (root, f) => fs.readFileSync(path.join(root, f), 'utf8');

section('1. which files get a new version');
ok('every version is six digits (layout-system.js refuses letters), one for each file named with ?v=', Object.keys(versions({})).length === 8 && Object.values(versions({})).every((v) => /^[1-9][0-9]{5}$/.test(v)), JSON.stringify(versions({})));
ok('nothing changed: the same versions, whichever folder it is built in', changed({}) === '');
ok('a file nothing else loads: that file only', changed({ 'docs/pro/js/alone.js': 'alone 2\n' }) === 'pro/js/alone.js');
ok('a lazy file: it, and the loader that names it', changed({ 'docs/pro/css/lazy.css': 'b{color:red}\n' }) === 'pro/css/lazy.css pro/js/loader.js');
ok('two files that load each other: both, and the loader', changed({ 'docs/pro/js/pair.js': "import('./lazy.js?v=7'); // 2\n" }) === 'pro/js/lazy.js pro/js/loader.js pro/js/pair.js');
ok('a file named as a path plus a variable counts as loaded', changed({ 'docs/pro/js/late.js': 'late 2\n' }) === 'pro/js/late.js pro/js/loader.js');
ok('a stylesheet through @import: both', changed({ 'docs/assets/css/base.css': 'a{color:red}\n' }) === 'assets/css/base.css assets/css/site.css');
ok('only the committed numbers differ: no new version, so nobody has to raise one', changed({
  'docs/pro/dashboard.html': SITE['docs/pro/dashboard.html'].replace('?v=9', '?v=10'),
  'docs/pro/js/loader.js': SITE['docs/pro/js/loader.js'].replace('?v=7', '?v=8'),
}) === '');
ok('a new way of minifying: every file', changed({ 'scripts/minify-shipped.js': 'minifier 2\n' }).split(' ').length === 8);

section('2. what is written');
{
  const root = site({});
  const back = path.join(TMP, 'back');
  const before = Object.fromEntries(Object.keys(SITE).map((f) => [f, fs.readFileSync(path.join(root, f))]));
  const v = S.plan(root).version;
  const run = (...a) => spawnSync(process.execPath, [SCRIPT, '--root', root, ...a], { encoding: 'utf8' });
  ok('--write needs a backup folder, and without one writes nothing', run('--write').status === 1 && read(root, 'docs/index.html') === SITE['docs/index.html']);
  const w = run('--write', '--backup', back);
  ok('--write succeeds', w.status === 0, w.stderr);
  ok('both pages name the loader with the same version', read(root, 'docs/pro/dashboard.html').includes('src="js/loader.js?v=' + v['pro/js/loader.js'] + '"') && read(root, 'docs/pro/customer.html').includes('src="/pro/js/loader.js?v=' + v['pro/js/loader.js'] + '"'));
  ok('…and nothing else in the page moved (BOM, CRLF, accents, other hosts)', read(root, 'docs/pro/dashboard.html') === SITE['docs/pro/dashboard.html'].replace('?v=9', '?v=' + v['pro/js/loader.js']).replace('?v=3', '?v=' + v['pro/js/alone.js']));
  const ran = new Function(read(root, 'docs/pro/js/loader.js') + 'return { B, R };')();
  ok('the loader names its files with their versions', ran.B.join() === 'js/lazy.js?v=' + v['pro/js/lazy.js'] + ',css/lazy.css?v=' + v['pro/css/lazy.css']);
  ok('a path plus a variable still runs, with the version in it', ran.R === '/pro/js/late.js?v=' + v['pro/js/late.js'] + '3', ran.R);
  ok('an image, a missing file and the service worker keep their text', read(root, 'docs/index.html').includes('a.svg?v=2') && read(root, 'docs/pro/customer.html').includes('js/gone.js?v=1') && read(root, 'docs/pro/sw.js') === SITE['docs/pro/sw.js']);
  ok('a second run does not write over the backup', run('--write', '--backup', back).status === 1);
  ok('stamping a stamped tree gives the same versions', JSON.stringify(S.plan(root).version) === JSON.stringify(v));
  const r = run('--restore', back);
  ok('--restore puts every byte back', r.status === 0 && Object.keys(SITE).every((f) => before[f].equals(fs.readFileSync(path.join(root, f)))), r.stdout + r.stderr);
  ok('--restore with no backup folder (the stamp step never ran) is not an error', run('--restore', path.join(TMP, 'none')).status === 0);
  ok('a tree with no versioned reference at all is refused', spawnSync(process.execPath, [SCRIPT, '--root', site(Object.fromEntries(Object.keys(SITE).filter((f) => /^docs/.test(f)).map((f) => [f, 'x\n']))), '--write', '--backup', path.join(TMP, 'b2')]).status === 1);
}

section('3. the real site');
{
  const p = S.plan(K.ROOT);
  ok(p.refs + ' references to ' + Object.keys(p.version).length + ' files are worked out', p.refs > 1000 && Object.keys(p.version).length > 500);
  const files = Object.keys(p.version), left = [];
  for (const [f, w] of p.writes) for (const m of w.after.matchAll(S.REF)) if (String(m[3]).length !== 6 && files.some((k) => k.endsWith(m[2].replace(/^[./]+/, '')))) left.push(f + ' ' + m[2]);
  ok('no hand-raised number is left on a file that exists', left.length === 0, left.slice(0, 5).join(', '));
  const lines = (t) => t.split('\n').length;
  ok('no page or script gains or loses a line', [...p.writes.values()].every((w) => lines(w.before) === lines(w.after)));
}

// The layout registry keeps a shared file only when its address fits a strict pattern. A first draft wrote letters,
// and Job Profit and Present opened without the files they need (found by the browser job, 2026-12-29).
section('3b. every screen layout keeps the files it needs');
{
  const f = 'pro/js/layout-system.js';
  const load = (code) => { const m = { exports: {} }; new Function('module', 'exports', code)(m, m.exports); return m.exports; };
  const count = (R) => R.listAll().map((l) => l.id + ' ' + (l.needs.script.length + l.needs.css.length)).join();
  const w = S.plan(K.ROOT).writes.get(f);
  const was = count(load(w.before)), now = count(load(w.after));
  ok('the registry loads, and names files with versions', /profit [1-9]/.test(was), was);
  ok('with the deploy\'s versions in it, no layout loses one', now === was, now);
}

section('4. the order of the deploy steps');
for (const [name, file, from] of [['the deploy', 'firebase-deploy.yml', ''], ['the browser job that walks the shipped build', 'ci.yml', 'pro-demo-zero-network:']]) {
  const all = fs.readFileSync(path.join(K.ROOT, '.github/workflows', file), 'utf8');
  const y = all.slice(from ? all.indexOf(from) : 0).replace(/^\s*#.*$/gm, '');
  const at = ['stamp-asset-versions.js --write --backup', 'minify-shipped.js --write', 'concat-shipped.js --write'].map((s) => y.indexOf(s));
  ok(name + ': versions, then minify, then join', at[0] > -1 && at[0] < at[1] && at[1] < at[2], at.join());
  if (!from) {
    const sentry = y.indexOf('window\\.__NBD_RELEASE'), host = y.indexOf('deploy --only hosting'), back = y.indexOf('stamp-asset-versions.js --restore');
    ok('after the Sentry release stamp, and undone only after Hosting', sentry > -1 && sentry < at[0] && host > at[2] && back > host, [sentry, host, back].join());
  }
}

done();

#!/usr/bin/env node
/**
 * scripts/stamp-asset-versions.js: work out every `?v=` at DEPLOY time, from what the file says.
 *
 * WHY. Each `js/x.js?v=N` used to be raised by hand in the pull request that changed x.js, and
 * script-loader.js's own number (dashboard.html, customer.html) in every PR that touched any lazy file. Two
 * PRs always wrote the same line, so each merge put every other open PR into conflict and through CI again
 * (30 of the 66 merges in the week to 2026-12-29 changed that one line). When two of them landed with the
 * same number, a changed file kept its old version (customer-bootstrap.module.js, 2026-12-29).
 *
 * WHAT. docs/ keeps whatever number is committed, and nobody raises it. On the deploy runner only, before
 * minify, every versioned reference to one of our .js/.mjs/.css files is rewritten to `?v=` and six digits, a hash of
 *   - the file's own bytes, with the version numbers inside it blanked, and
 *   - the same for every versioned file it loads, and what those load in turn. script-loader.js names 300+
 *     files, and its shipped text changes when any of their versions does, so its version has to as well.
 *     Files that load each other are fine: the hash is over the set, not a chain.
 *   - scripts/minify-shipped.js, so a change in how files are minified also changes the versions.
 * Same content = same version, whoever deploys and in whatever order PRs merged, so a browser and the CRM's
 * offline copy (docs/pro/sw.js keeps files by exact ?v= address) fetch exactly the files that changed.
 *
 * A path joined to a variable ('/pro/js/x.js?v=' + V) gets the six digits put after `?v=`; V stays.
 * Left alone: references to files that do not exist, other hosts, images, data and vendor copies without ?v=,
 * and the service workers' own text. Bytes other than the version are never changed (read as latin1).
 *
 * All or nothing: everything is worked out in memory first. Any error exits 1 with nothing written, and the
 * deploy stops there with the live site as it was.
 *
 * USAGE
 *   node scripts/stamp-asset-versions.js                        # dry run on this checkout: counts
 *   node scripts/stamp-asset-versions.js --json                 # { "pro/js/x.js": "<version>", … }
 *   node scripts/stamp-asset-versions.js --write --backup DIR   # deploy runner: rewrite docs/, originals in DIR
 *   node scripts/stamp-asset-versions.js --restore DIR          # put those originals back (no DIR = nothing to do)
 *   --root D for another checkout.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const slash = (p) => p.split(path.sep).join('/');
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const WORKERS = new Set(['sw.js', 'pro/sw.js', 'pro/firebase-messaging-sw.js', 'pro/explore/demo-sw.js']);

// opening quote, bracket or `=`; the path; `?v=`; then a version, or nothing before `' + V`.
const REF = /(["'`(=]\s*)((?:\.{0,2}\/)?[\w@./-]+\.(?:m?js|css))\?v=(?:([\w.-]+)|(?=["'`]\s*\+))/g;

function listFiles(docs) {
  const out = [];
  (function walk(d) {
    for (const f of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, f.name);
      if (f.isDirectory()) { if (f.name !== 'node_modules') walk(p); }
      else if (/\.(html?|m?js|css)$/.test(f.name) && !/\.min\.(js|css)$/.test(f.name)) out.push(slash(path.relative(docs, p)));
    }
  })(docs);
  return out.sort();
}

/** The docs-relative file a reference points at, or null. In a page: from the page. In a script: from its
 *  folder, else the nearest folder above it where the file exists (loaders write page-relative paths). */
function makeResolver(docs) {
  const known = new Map();
  const has = (p) => { if (!known.has(p)) known.set(p, fs.existsSync(p)); return known.get(p); };
  return (from, url) => {
    if (/^\/\//.test(url)) return null;
    const inside = (p) => (has(p) && !path.relative(docs, p).startsWith('..') ? slash(path.relative(docs, p)) : null);
    if (url.startsWith('/')) return inside(path.join(docs, url));
    let dir = path.dirname(path.join(docs, from));
    for (;;) {
      const hit = inside(path.resolve(dir, url));
      if (hit) return hit;
      if (!/\.m?js$/.test(from) || dir === path.resolve(docs)) return null;
      dir = path.dirname(dir);
    }
  };
}

function plan(root) {
  const docs = path.resolve(root, 'docs');
  const resolve = makeResolver(docs);
  const text = new Map(), own = new Map(), loads = new Map();
  let refs = 0;
  const assets = new Set();
  const read = (f) => fs.readFileSync(path.join(docs, f), 'latin1');
  for (const f of listFiles(docs)) if (!WORKERS.has(f)) text.set(f, read(f));
  const scan = (f, t) => {
    const to = new Set();
    const blank = t.replace(REF, (all, pre, url) => {
      const a = resolve(f, url);
      if (!a) return all;
      to.add(a);
      return pre + url + '?v=';
    });
    own.set(f, sha(blank));
    loads.set(f, to);
    return to;
  };
  for (const [f, t] of text) for (const a of scan(f, t)) assets.add(a);
  for (const a of assets) if (!own.has(a)) { own.set(a, sha(read(a))); loads.set(a, new Set()); } // a worker or a .min file named with ?v=
  const salt = sha(fs.readFileSync(path.join(root, 'scripts/minify-shipped.js'), 'latin1').replace(/\r\n/g, '\n'));
  const version = {};
  for (const a of [...assets].sort()) {
    const seen = new Set([a]);
    for (const x of seen) for (const y of loads.get(x)) seen.add(y); // a Set grows while it is walked
    const hash = sha([salt, a, ...[...seen].sort().map((x) => x + ' ' + own.get(x))].join('\n'));
    // Six digits, never letters: layout-system.js (pathList) drops a layout's file whose ?v= is not 1 to 6 digits.
    version[a] = String(100000 + parseInt(hash.slice(0, 12), 16) % 900000);
  }
  const writes = new Map();
  for (const [f, t] of text) {
    const next = t.replace(REF, (all, pre, url) => {
      const a = resolve(f, url);
      if (!a) return all;
      refs++;
      return pre + url + '?v=' + version[a];
    });
    if (next !== t) writes.set(f, { before: t, after: next });
  }
  return { docs, version, writes, refs };
}

function write(p, backup) {
  const back = path.resolve(backup);
  if (fs.existsSync(back)) throw new Error('backup folder already exists: ' + back);
  for (const [f, w] of p.writes) {
    const to = path.join(back, f);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.writeFileSync(to, w.before, 'latin1');
  }
  for (const [f, w] of p.writes) fs.writeFileSync(path.join(p.docs, f), w.after, 'latin1');
}

function restore(root, backup) {
  const back = path.resolve(backup);
  if (!fs.existsSync(back)) return 0;
  const files = listFiles(back);
  for (const f of files) fs.copyFileSync(path.join(back, f), path.join(root, 'docs', f));
  return files.length;
}

function main() {
  const arg = (n) => { const i = process.argv.indexOf(n); return i > -1 ? process.argv[i + 1] : null; };
  const root = path.resolve(arg('--root') || path.join(__dirname, '..'));
  if (process.argv.includes('--restore')) {
    if (!arg('--restore')) throw new Error('--restore needs the backup folder');
    console.log(`stamp-asset-versions: put ${restore(root, arg('--restore'))} file(s) back.`);
    return;
  }
  const p = plan(root);
  if (process.argv.includes('--json')) { console.log(JSON.stringify(p.version, null, 1)); return; }
  if (p.refs === 0) throw new Error('found no versioned reference under docs/; refusing to guess');
  if (process.argv.includes('--write')) {
    if (!arg('--backup')) throw new Error('--write needs --backup DIR');
    write(p, arg('--backup'));
  }
  console.log(`stamp-asset-versions: ${p.refs} references to ${Object.keys(p.version).length} files in ${p.writes.size} pages, scripts and stylesheets${process.argv.includes('--write') ? ', written' : ' (dry run)'}.`);
}

if (require.main === module) {
  try { main(); } catch (e) { console.error('stamp-asset-versions: ' + e.message + ' (nothing deployed from here)'); process.exit(1); }
}
module.exports = { plan, write, restore, listFiles, REF };

/**
 * tests/deepgram-mip-opt-out-2026-12-22.test.js
 *
 * Deepgram puts every request into its Model Improvement Partnership Program
 * (it may use the audio to improve its models) unless that request carries
 * mip_opt_out=true. There is no account-wide switch, so the flag has to ride
 * on every call.
 *
 * As of 2026-12-22 NBD Pro makes NO Deepgram calls: dictate's fallback and
 * transcribeVoiceMemo both moved to Groq on 2026-10-04, and DEEPGRAM_API_KEY
 * only ever held the deploy stub. This guard keeps it that way for the
 * training question: any file under functions/ or docs/ that names a Deepgram
 * endpoint or SDK must send mip_opt_out=true once for each endpoint it names,
 * so a Deepgram call can't come back without the opt-out.
 *
 * The checker is exercised against fixtures first, so the guard is shown to
 * fail on a call that lacks the flag, not just to pass on an empty tree.
 *
 * Run: node tests/deepgram-mip-opt-out-2026-12-22.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SCAN = ['functions', 'docs'];
const SKIP_DIR = new Set(['node_modules', '.git', 'vendor', 'firebase']);
const EXT = /\.(?:js|mjs|cjs|ts|html)$/;

let passed = 0, failed = 0;
const fails = [];
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); failed++; fails.push(label); }
}

// Comments mention Deepgram's history; only code counts.
function stripComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/mg, '$1').replace(/<!--[\s\S]*?-->/g, '');
}

const ENDPOINT = /api\.deepgram\.com|wss:\/\/[\w.-]*deepgram\.com|['"`]@deepgram\/sdk['"`]/g;
const OPT_OUT = /mip_opt_out\s*(?:=|:)\s*['"`]?true/g;

/** Returns null when the code is fine, else why it isn't. */
function checkCode(code) {
  const c = stripComments(code);
  const calls = (c.match(ENDPOINT) || []).length;
  const optOuts = (c.match(OPT_OUT) || []).length;
  if (calls === 0) return null;
  if (optOuts < calls) return `${calls} Deepgram endpoint(s), ${optOuts} mip_opt_out=true`;
  return null;
}

console.log('\nCHECKER — fails on a call without the opt-out');
ok('a bare REST call is flagged',
   checkCode("fetch('https://api.deepgram.com/v1/listen?model=nova-3', { method: 'POST' })") !== null);
ok('the SDK without the flag is flagged',
   checkCode("const { createClient } = require('@deepgram/sdk'); dg.listen.prerecorded.transcribeFile(buf, { model: 'nova-3' })") !== null);
ok('two calls with one opt-out is flagged',
   checkCode("u1='https://api.deepgram.com/v1/listen?mip_opt_out=true'; u2='https://api.deepgram.com/v1/speak'") !== null);
ok('a call carrying mip_opt_out=true passes',
   checkCode("fetch('https://api.deepgram.com/v1/listen?model=nova-3&mip_opt_out=true')") === null);
ok('the SDK with mip_opt_out: true passes',
   checkCode("require('@deepgram/sdk'); transcribeFile(buf, { model: 'nova-3', mip_opt_out: true })") === null);
ok('a comment that names Deepgram is not a call',
   checkCode("// moved off https://api.deepgram.com/v1/listen on 2026-10-04\nconst x = 1;") === null);

console.log('\nTREE — every Deepgram call in functions/ and docs/ opts out');
function walk(dir, out) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.isDirectory()) { if (!SKIP_DIR.has(ent.name)) walk(path.join(dir, ent.name), out); }
    else if (EXT.test(ent.name)) out.push(path.join(dir, ent.name));
  }
  return out;
}
const files = SCAN.flatMap((d) => walk(path.join(ROOT, d), []));
const offenders = [];
let callingFiles = 0;
for (const f of files) {
  const why = checkCode(fs.readFileSync(f, 'utf8'));
  if (why) offenders.push(path.relative(ROOT, f) + ': ' + why);
}
for (const f of files) {
  const n = (stripComments(fs.readFileSync(f, 'utf8')).match(ENDPOINT) || []).length;
  if (n) callingFiles++;
}
ok(`scanned ${files.length} files; none calls Deepgram without mip_opt_out=true`,
   offenders.length === 0, offenders.join('; '));
console.log(`  (files that call Deepgram today: ${callingFiles})`);

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) { console.log('FAILED:\n  - ' + fails.join('\n  - ')); process.exit(1); }

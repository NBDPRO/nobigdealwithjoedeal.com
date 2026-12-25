/**
 * tests/tenant-timezone-readers-2026-12-21.test.js — CRM sweep J-052.
 *
 * Settings › Company Profile › Time zone (company-timezone-settings.js)
 * writes companyProfile.timeZone, and writes the older lowercase `timezone`
 * only when one is already there. Five server readers looked at `timezone`
 * alone, so a company that picked Chicago or Denver in Settings kept counting
 * in Eastern for: document expiry, the document follow-up reminder's time,
 * sub paperwork expiry, the messaging center and page revenue's "today".
 * NBD itself was never affected (Eastern either way). Each now reads both,
 * the older spelling first, as agent-mcp-logic.js companyTimeZone does.
 *
 * Runs each real reader, sliced from its file, against a fake profile.
 *
 * Run: node tests/tenant-timezone-readers-2026-12-21.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const FN = path.join(__dirname, '..', 'functions');
const read = (f) => fs.readFileSync(path.join(FN, f), 'utf8');

let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? '\n      got: ' + JSON.stringify(detail) : '')); }
}
function slice(file, name) {
  const src = read(file);
  const a = src.indexOf('async function ' + name + '(db, companyId) {');
  const b = src.indexOf('\n}\n', a) + 2;
  // eslint-disable-next-line no-new-func
  return a < 0 ? null : new Function('L', src.slice(a, b) + '\nreturn ' + name + ';')({ DEFAULT_TZ: 'America/New_York' });
}
const dbWith = (profile) => ({ doc: () => ({ get: async () => ({ exists: !!profile, data: () => profile }) }) });

(async () => {
  for (const [file, name] of [['company-doc-expiry.js', 'zoneFor'], ['doc-link-followup.js', 'tzFor'], ['sub-paperwork-watch.js', 'zoneFor']]) {
    const fn = slice(file, name);
    ok(file + ': reader found', typeof fn === 'function');
    if (!fn) continue;
    ok(file + ': the zone Settings writes (timeZone) is used', (await fn(dbWith({ timeZone: 'America/Chicago' }), 'co1')) === 'America/Chicago');
    ok(file + ': the older timezone still wins when both are there', (await fn(dbWith({ timezone: 'America/Denver', timeZone: 'America/Chicago' }), 'co1')) === 'America/Denver');
    ok(file + ': none or a bad name is Eastern', (await fn(dbWith({}), 'co1')) === 'America/New_York' && (await fn(dbWith({ timeZone: 'Not/AZone' }), 'co1')) === 'America/New_York');
  }
  const mr = read('marketing-report.js');
  ok('marketing-report and messaging-center read timeZone too',
    /\(prof\.data\(\) \|\| \{\}\)\.timezone \|\| \(prof\.data\(\) \|\| \{\}\)\.timeZone/.test(mr)
    && /tz: \(tzDoc && \(tzDoc\.timezone \|\| tzDoc\.timeZone\)\) \|\| L\.DEFAULT_TZ/.test(read('messaging-center.js')));

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) process.exit(1);
})();

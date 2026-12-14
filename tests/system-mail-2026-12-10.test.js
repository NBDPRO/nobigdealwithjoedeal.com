/**
 * tests/system-mail-2026-12-10.test.js
 *
 * functions/system-mail.js: the one place NBD Pro's own automated digests get
 * their "[NBD Pro System]" subject prefix and "NBD Pro System" From label, so
 * Jo's mail rules can file them without touching real customer mail.
 *
 *   1. the subject: prefixed once, never doubled, trimmed, never throws
 *   2. the From: same verified address with the system display name; an
 *      unparseable sender is left exactly as configured (a label is never
 *      worth a rejected send); SYSTEM_EMAIL_FROM swaps in a separate address
 *   3. it is pure: no send path, so nothing to register in SEND_PATHS
 *
 * Run: node tests/system-mail-2026-12-10.test.js
 */
'use strict';

const path = require('path');
const SM = require(path.join(__dirname, '..', 'functions', 'system-mail.js'));

let passed = 0, failed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail ? '\n      ' + detail : '')); }
}

console.log('\n1. subject');
ok('the prefix is exactly [NBD Pro System]', SM.SYSTEM_PREFIX === '[NBD Pro System]');
ok('a plain subject gets it once', SM.systemSubject('Health alert') === '[NBD Pro System] Health alert');
ok('it is idempotent (the producer and the queue worker may both apply it)', SM.systemSubject(SM.systemSubject('Health alert')) === '[NBD Pro System] Health alert');
ok('surrounding whitespace is trimmed', SM.systemSubject('  Today (Mon, Dec 14): nothing new  ') === '[NBD Pro System] Today (Mon, Dec 14): nothing new');
ok('an emoji lead (urgent) stays visible after the prefix', SM.systemSubject('🚨 Calls: 2 things you said you\'d do') === '[NBD Pro System] 🚨 Calls: 2 things you said you\'d do');
ok('empty / null / undefined never throw and still carry the prefix', SM.systemSubject('') === '[NBD Pro System]' && SM.systemSubject(null) === '[NBD Pro System]' && SM.systemSubject(undefined) === '[NBD Pro System]');
ok('a number-ish subject is coerced', SM.systemSubject(42) === '[NBD Pro System] 42');
ok('isSystemSubject sees the prefix, and only at the start', SM.isSystemSubject('[NBD Pro System] x') && !SM.isSystemSubject('Re: [NBD Pro System] x') && !SM.isSystemSubject('New Lead: Dee Fox') && !SM.isSystemSubject(null));
ok('a real customer-facing subject is not touched by anything but the explicit call', 'Your estimate from No Big Deal Home Solutions'.indexOf(SM.SYSTEM_PREFIX) === -1);

console.log('\n2. from');
const SAME = 'jd@nobigdealwithjoedeal.com';
ok('"Name <addr>" keeps the address, swaps the display name', SM.systemFrom('Joe Deal <' + SAME + '>', {}) === 'NBD Pro System <' + SAME + '>');
ok('a quoted display name works the same', SM.systemFrom('"Joe Deal" <' + SAME + '>', {}) === 'NBD Pro System <' + SAME + '>');
ok('a bare address gets the label', SM.systemFrom(SAME, {}) === 'NBD Pro System <' + SAME + '>');
ok('<addr> alone gets the label', SM.systemFrom('<' + SAME + '>', {}) === 'NBD Pro System <' + SAME + '>');
ok('the address is NEVER changed (same verified sender, no deliverability risk)', /<jd@nobigdealwithjoedeal\.com>$/.test(SM.systemFrom('NBD Pro <noreply@nobigdealwithjoedeal.com>', {})) === false && /<noreply@nobigdealwithjoedeal\.com>$/.test(SM.systemFrom('NBD Pro <noreply@nobigdealwithjoedeal.com>', {})));
ok('an unparseable sender comes back exactly as given', SM.systemFrom('not an address', {}) === 'not an address' && SM.systemFrom('Joe <>', {}) === 'Joe <>');
ok('empty / null configured never throws (the caller falls back to its own default first)', SM.systemFrom('', {}) === '' && SM.systemFrom(null, null) === '' && SM.systemFrom(undefined, undefined) === '');
ok('a display name with an injection attempt is dropped, not copied', SM.systemFrom('Evil\r\nBcc: x@y.z <' + SAME + '>', {}) === 'NBD Pro System <' + SAME + '>');
ok('...and the label never carries a newline', !/[\r\n]/.test(SM.systemFrom('Joe\nDeal <' + SAME + '>', {})));

console.log('\n2b. SYSTEM_EMAIL_FROM');
ok('a valid override wins (a separate address Jo has verified)', SM.systemFrom('Joe Deal <' + SAME + '>', { SYSTEM_EMAIL_FROM: 'NBD Pro System <system@nobigdealwithjoedeal.com>' }) === 'NBD Pro System <system@nobigdealwithjoedeal.com>');
ok('a bare override address is accepted as given', SM.systemFrom('x@y.co', { SYSTEM_EMAIL_FROM: 'system@nobigdealwithjoedeal.com' }) === 'system@nobigdealwithjoedeal.com');
ok('a malformed override is ignored (falls back to the relabelled sender)', SM.systemFrom('Joe Deal <' + SAME + '>', { SYSTEM_EMAIL_FROM: 'garbage' }) === 'NBD Pro System <' + SAME + '>');
ok('an empty override is ignored', SM.systemFrom('Joe Deal <' + SAME + '>', { SYSTEM_EMAIL_FROM: '   ' }) === 'NBD Pro System <' + SAME + '>');

console.log('\n3. pure');
{
  const fs = require('fs');
  const src = fs.readFileSync(path.join(__dirname, '..', 'functions', 'system-mail.js'), 'utf8');
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '');
  ok('it never sends mail itself (so it needs no SEND_PATHS entry)', !/emails\.send|require\(['"]resend['"]\)/.test(code));
  ok('it does no I/O (no fs, no network, no Firestore)', !/require\(['"](fs|http|https|firebase-admin[^'"]*|firebase-functions[^'"]*)['"]\)/.test(code));
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) { console.log('\nFAILED:'); for (const f of fails) console.log('  - ' + f); process.exit(1); }

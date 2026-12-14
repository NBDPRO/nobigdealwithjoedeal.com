/**
 * crm-wording-sweep-2026-12-14.test.js
 * Joe's Dec 14 wording sweep (J-019, PR #3477): the referral-code email names no
 * reward, and the CRM adjuster lines use his approved sentence. Behaviour checks
 * (Company Profile services, the referral card) are in
 * crm-g7-documents-wording-2026-12-14.test.js.
 */
'use strict';
const K = require('./lib/src-kit.js');
let passed = 0, failed = 0; const fails = [];
function ok(name, cond, extra) { if (cond) { passed++; console.log('  ✓ ' + name); } else { failed++; fails.push(name); console.log('  ✗ ' + name + (extra ? '\n      ' + String(extra).slice(0, 400) : '')); } }

const ef = K.read('functions/email-functions.js');
const at = ef.indexOf('referralCode: {');
const refMail = at > 0 ? ef.slice(at, at + 1200) : '';
ok('referral email: found the referralCode template', at > 0 && refMail.indexOf('{referralCode}') !== -1);
ok('referral email: no "Get Rewarded", "Earn", "$100" or "bonus"', refMail && !/Get Rewarded|Earn|\$100|bonus/i.test(refMail), refMail);

const FILES = ['docs/pro/js/storm-integration.js', 'docs/pro/js/storm-center.js', 'docs/pro/js/document-generator-library.js', 'docs/pro/js/email_system.js'];
const left = FILES.filter((p) => /meet (with )?your adjuster/i.test(K.read(p)));
ok('no "meet your adjuster" / "meet with your adjuster" in ' + FILES.length + ' CRM files', left.length === 0, left.join(', '));
const approved = FILES.filter((p) => /be at the home to point out the damage (we|I) documented\./.test(K.read(p)));
ok('every one of those files uses the approved "point out the damage" sentence', approved.length === FILES.length, FILES.filter((p) => approved.indexOf(p) === -1).join(', '));

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) { console.log('FAILED: ' + fails.join(' | ')); process.exit(1); }

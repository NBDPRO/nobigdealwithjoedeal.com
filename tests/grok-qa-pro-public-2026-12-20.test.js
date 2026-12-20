/**
 * tests/grok-qa-pro-public-2026-12-20.test.js
 *
 * Grok's Dec 20 2026 pass over the public NBD Pro pages (J-037):
 * the facts these pages state must match the product and each other.
 * Run: node tests/grok-qa-pro-public-2026-12-20.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
let passed = 0, failed = 0;
function ok(name, cond) { if (cond) { passed++; console.log('  ✓ ' + name); } else { failed++; console.log('  ✗ ' + name); } }
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

const reg = read('docs/pro/register.html');
ok('register: the portal tracker is 9 steps, as /pro and portal.js say', /a 9-step tracker/.test(reg) && !/a 5-step tracker/.test(reg) && /9-step tracker/.test(read('docs/pro/index.html')));
ok('register: the title no longer promises a trial for the free tier', /<title>Join NBD Pro — Start Free<\/title>/.test(reg));
const rjs = read('docs/pro/js/pages/register.js');
ok('register banner: Team and Growth state the 14-day trial and card up front', (rjs.match(/Includes a 14-day free trial\. Stripe asks for a card up front; cancel before day 14 and you are not charged\./g) || []).length === 2);
ok('register banner: Starter states it has no trial', /Starter has no free trial\./.test(rjs) && /meta\.trial/.test(rjs));
ok('pricing FAQ says the same (Starter has no trial)', /Starter has no trial/.test(read('docs/pro/pricing.html')));

const login = read('docs/pro/login.html');
ok('login: both plan links go to /pro/pricing', (login.match(/<a href="\/pro\/pricing">See membership plans/g) || []).length === 2 && !/View plans<\/a>/.test(login));
ok('pricing footer carries the © line', /© 2026 No Big Deal Home Solutions · nobigdealwithjoedeal\.com/.test(read('docs/pro/pricing.html')));
ok('/pro: the phone screenshot has alt text', /pl-hero-phone"><img src="\/assets\/images\/pro\/pro-today\.webp"[^>]*alt="[^"]+"/.test(read('docs/pro/index.html')));

const dir = 'docs/pro/blog/';
const posts = fs.readdirSync(path.join(__dirname, '..', dir)).filter((f) => f.endsWith('.html'));
const blogs = posts.map((f) => read(dir + f));
ok('blog: no made-up "Services" (Local Authority System, Sales Training…)', blogs.every((h) => !/Local Authority System|Marketing Blueprints|Sales Training|Business Systems/.test(h)));
ok('blog: CTAs say Start free → /pro/register, with Log in', blogs.every((h) => !/Open NBD Pro &rarr;|Open the App/.test(h) && /href="\/pro\/register"[^>]*>Start free/.test(h) && /href="\/pro\/login">Log in</.test(h)));
ok('blog hub has og:title / og:url / og:image', /og:title/.test(read(dir + 'index.html')) && /og:url/.test(read(dir + 'index.html')) && /og:image/.test(read(dir + 'index.html')));

const how = read('docs/pro/how-to.html');
ok('how-to: Lien Waiver is listed as shipped, not "Coming soon"', /<strong>Lien Waiver<\/strong> — Conditional or unconditional/.test(how) && !/Lien Release \/ Waiver<\/strong> — Coming soon/.test(how));
ok('lien_waiver really is a document type', /lien_waiver:\s*\{ name: 'Lien Waiver'/.test(read('docs/pro/js/document-generator-library.js')));
ok('how-to: Scope of Work no longer "planned but not shipped"', !/<li>Scope of Work \(SOW\) document — separate from contract<\/li>/.test(how) && /scope_of_work/.test(read('docs/pro/js/document-generator-templates.js')));
ok('how-to: Billing lists Team $149 and matches pricing (you + 2 reps, you + 5 reps)', /Team \(\$149\/mo, 150 leads\/mo, 100 AI calls, you \+ 2 reps\)/.test(how) && /Growth \(\$299\/mo, 500 leads\/mo, you \+ 5 reps\)/.test(how));

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);

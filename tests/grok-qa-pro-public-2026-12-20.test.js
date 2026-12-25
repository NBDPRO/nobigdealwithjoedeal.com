/**
 * tests/grok-qa-pro-public-2026-12-20.test.js
 *
 * Grok's Dec 20 2026 pass over the public NBD Pro pages (J-037): what these
 * pages state must match the product and each other. Pages are parsed (not
 * pattern-matched); the register banner and the document catalog are run.
 * Run: node tests/grok-qa-pro-public-2026-12-20.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const K = require('./lib/src-kit');
const H = require('./helpers/clause-v1-harness');

let passed = 0, failed = 0;
function ok(name, cond, d) { if (cond) { passed++; console.log('  ✓ ' + name); } else { failed++; console.log('  ✗ ' + name + (d ? ' — ' + d : '')); } }
const page = (p) => K.parseTags(K.read(p));
const words = (el) => (el ? (el.text != null ? el.text : (el.$('body') || { text: '' }).text).replace(/\s+/g, ' ').trim() : '');

console.log('Register');
{
  const reg = page('docs/pro/register.html');
  ok('the title no longer promises a trial for the free tier', words(reg.$('title')) === 'Join NBD Pro — Start Free', words(reg.$('title')));
  const tracker = (doc) => (words(doc).match(/a (\d+)-step tracker/i) || [])[1];
  ok('the portal tracker is 9 steps, as /pro says', tracker(reg) === '9' && /9-step tracker/.test(words(page('docs/pro/index.html'))), tracker(reg));
  // The real renderPlanBanner + PLAN_DISPLAY, run for each plan.
  const RJ = K.read('docs/pro/js/pages/register.js');
  const pAt = RJ.indexOf('const PLAN_DISPLAY = {');
  const plans = RJ.slice(pAt, K.matchBrace(RJ, RJ.indexOf('{', pAt)) + 1) + ';';
  const banner = (plan) => {
    const host = { textContent: '', style: {} };
    const c = { window: { location: { search: '?plan=' + plan } }, URLSearchParams, document: { getElementById: (id) => (id === 'regPlanBanner' ? host : null) },
      sessionStorage: { getItem: () => null }, inviteIntent: false, PLAN_INTENTS: ['starter', 'team', 'growth'] };
    vm.createContext(c);
    vm.runInContext(plans + '\n' + K.sliceFn(RJ, 'renderPlanBanner') + '\nrenderPlanBanner();', c);
    return host.textContent;
  };
  const TRIAL = 'Includes a 14-day free trial. Stripe asks for a card up front; cancel before day 14 and you are not charged.';
  ok('Team and Growth state the 14-day trial and the card up front', banner('team').endsWith(TRIAL) && banner('growth').endsWith(TRIAL), banner('team'));
  ok('Starter states it has no trial', banner('starter').endsWith('Starter has no free trial.'), banner('starter'));
  const faq = words(page('docs/pro/pricing.html'));
  ok('the pricing page says the same', faq.indexOf('Starter has no trial') !== -1 && faq.indexOf('cancel before day 14 and you are not charged') !== -1);
}

console.log('Login, pricing, /pro');
{
  const login = page('docs/pro/login.html');
  const plansLinks = login.$$('a').filter((a) => /membership plans|view plans/i.test(words(a)));
  ok('every plans link goes to /pro/pricing', plansLinks.length === 3 && plansLinks.every((a) => a.attr('href') === '/pro/pricing'), plansLinks.map((a) => a.attr('href') + ' ' + words(a)).join(' | '));
  const foot = page('docs/pro/pricing.html').$('.footer');
  ok('pricing footer carries the © line', words(foot).indexOf('© 2026 No Big Deal Home Solutions') !== -1, words(foot));
  const img = page('docs/pro/index.html').$('.pl-hero-phone img');
  ok('/pro: the phone screenshot has alt text', !!img && (img.attr('alt') || '').length > 10);
}

console.log('Pro blog');
{
  const dir = 'docs/pro/blog/';
  const docs = fs.readdirSync(path.join(K.ROOT, dir)).filter((f) => f.endsWith('.html')).map((f) => ({ f, d: page(dir + f) }));
  const MADE_UP = ['Local Authority System', 'Marketing Blueprints', 'Sales Training', 'Business Systems'];
  ok('no made-up "Services" links', docs.every(({ d }) => d.$$('a').every((a) => MADE_UP.indexOf(words(a)) === -1)));
  ok('no "Open NBD Pro" / "Open the App" buttons', docs.every(({ d }) => d.$$('a').every((a) => !/^Open (NBD Pro|the App)/.test(words(a)))));
  ok('every page has Start free → /pro/register and Log in → /pro/login', docs.every(({ d }) => d.$$('a[href="/pro/register"]').some((a) => /^Start free/.test(words(a))) && d.$$('a[href="/pro/login"]').some((a) => words(a) === 'Log in')),
    docs.filter(({ d }) => !d.$$('a[href="/pro/register"]').length).map((x) => x.f).join());
  const hub = docs.find((x) => x.f === 'index.html').d;
  ok('blog hub has og:title / og:url / og:image', ['og:title', 'og:url', 'og:image'].every((p) => !!hub.$('meta[property="' + p + '"]')));
}

console.log('How-to');
{
  const how = page('docs/pro/how-to.html');
  const lis = how.$$('li').map(words);
  ok('Lien Waiver is listed as shipped, not "Coming soon"', lis.some((t) => /^Lien Waiver — Conditional or unconditional/.test(t)) && !lis.some((t) => /Lien Release \/ Waiver — Coming soon/.test(t)));
  ok('Scope of Work is not in "planned but not yet shipped"', !lis.some((t) => /^Scope of Work \(SOW\) document/.test(t)));
  // The CRM really has both document types.
  const env = H.docs({});
  H.load(env, 'docs/pro/js/document-generator-library.js');
  const T = env.win.NBDDocGen.DOCUMENT_TYPES;
  ok('lien_waiver and scope_of_work really are document types', !!(T.lien_waiver && T.scope_of_work));
  const lede = words(how.$$('p.section-lede').find((p) => /Starter \(\$99\/mo\)/.test(words(p))));
  ok('Billing lists Team $149 and matches pricing (you + 2 reps, you + 5 reps)', lede.indexOf('Team ($149/mo, 150 leads/mo, 100 AI calls, you + 2 reps)') !== -1 && lede.indexOf('Growth ($299/mo, 500 leads/mo, you + 5 reps)') !== -1, lede);
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);

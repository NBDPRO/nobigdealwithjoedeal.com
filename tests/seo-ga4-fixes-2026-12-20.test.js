/**
 * tests/seo-ga4-fixes-2026-12-20.test.js — Grok's Dec 20 SEO / GA4 audit, the
 * analytics half (documentation/audit/SEO-GA4-FIXES-2026-12-20.md).
 *
 *   1. ga-loader.js fetches gtag.js on the live site only. GA4 held 46,051 of
 *      47,307 sessions (90 days) from 127.0.0.1, plus hits from the Firebase
 *      mirrors, so the host check is an allow-list now.
 *   2. phone_click: one per tel: tap, from contact-tap.js on every tagged page
 *      and from inspect-analytics.js on /inspect. sms: sends none; a double tap
 *      on the same link sends one; another link tapped at once still counts.
 *   3. The six public NBD Pro pages carry the GA4 tag; the CRM app does not.
 *
 * Zero deps. Run: node tests/seo-ga4-fixes-2026-12-20.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

let passed = 0, failed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' — ' + JSON.stringify(detail) : '')); }
}

// ── 1. ga-loader.js host allow-list ──────────────────────────────────────────
console.log('\n1. ga-loader.js loads gtag.js on the live site only');
const GA = read('docs/assets/js/ga-loader.js');
const URL_OK = 'https://www.googletagmanager.com/gtag/js?id=G-8PG7N9Q3DL';
function runLoader(hostname) {
  const listeners = {}, appended = [], timers = [];
  const ctx = {
    location: { hostname },
    document: {
      readyState: 'complete',
      currentScript: { getAttribute: (k) => (k === 'data-gtag' ? URL_OK : null) },
      createElement: () => ({ async: false, src: '' }),
      head: { appendChild: (s) => appended.push(s) },
    },
    addEventListener: (e, fn) => { (listeners[e] = listeners[e] || []).push(fn); },
    removeEventListener: (e, fn) => { listeners[e] = (listeners[e] || []).filter((f) => f !== fn); },
    setTimeout: (fn) => { timers.push(fn); },
  };
  vm.createContext(ctx);
  vm.runInContext(GA, ctx);
  (listeners.scroll || []).slice().forEach((f) => f());
  timers.forEach((f) => f());
  return appended.length;
}
for (const h of ['nobigdealwithjoedeal.com', 'www.nobigdealwithjoedeal.com', 'NoBigDealWithJoeDeal.com']) {
  ok('live host ' + h + ' fetches gtag.js once', runLoader(h) === 1);
}
for (const h of ['127.0.0.1', '127.0.0.2', 'localhost', '[::1]', '', 'nobigdeal-pro.web.app',
  'nobigdeal-pro.firebaseapp.com', 'nobigdeal-pro--pr3553-ab12cd34.web.app', 'nobigdealwithjoedeal.com.evil.test',
  'staging.nobigdealwithjoedeal.com', '192.168.1.20']) {
  ok('non-live host "' + h + '" never fetches gtag.js', runLoader(h) === 0);
}

// ── 2. phone_click ───────────────────────────────────────────────────────────
function link(href, parent) {
  const self = { href, parent: parent || null };
  self.getAttribute = (k) => (k === 'href' ? href : null);
  self.closest = (sel) => {
    for (const s of sel.split(',').map((x) => x.trim())) {
      if (s.startsWith('a[href^="tel:"]') && /^tel:/.test(href)) return self;
      if (s.startsWith('a[href^="sms:"]') && /^sms:/.test(href)) return self;
      if (parent && s === parent) return {};
    }
    return null;
  };
  return self;
}
function harness(file, opts) {
  const o = opts || {};
  const events = []; let handler = null; let now = 1000000;
  const win = { gtag: (t, name, p) => events.push({ name, p }) };
  const ctx = {
    window: win,
    location: { pathname: o.path || '/services/roof-repair' },
    Date: { now: () => now },
    document: {
      querySelector: () => null,
      getElementById: () => null,
      readyState: 'loading',
      addEventListener: (t, h) => { if (t === 'click') handler = h; },
    },
    MutationObserver: undefined,
  };
  vm.runInNewContext(read(file), ctx);
  return {
    events,
    phone: () => events.filter((e) => e.name === 'phone_click'),
    tap: (a) => handler && handler({ target: a }),
    wait: (ms) => { now += ms; },
  };
}

console.log('\n2a. contact-tap.js sends phone_click on tel: taps');
{
  const t = harness('docs/assets/js/contact-tap.js', { path: '/areas/mason-oh' });
  const footer = link('tel:+18594207382', 'footer');
  const header = link('tel:+18594207382', 'header');
  t.tap(footer);
  ok('a tel: tap sends one contact_tap and one phone_click', t.events.length === 2 && t.phone().length === 1, t.events);
  ok('phone_click carries link_location and page_path, never the number',
    t.phone()[0].p.link_location === 'footer' && t.phone()[0].p.page_path === '/areas/mason-oh' && !JSON.stringify(t.phone()[0].p).includes('859'), t.phone());
  t.tap(footer); t.wait(500); t.tap(footer);
  ok('a double tap on the same link within 2 s sends no second phone_click', t.phone().length === 1, t.phone().length);
  ok('…but contact_tap still logs every tap (unchanged since 2026-11-26)', t.events.filter((e) => e.name === 'contact_tap').length === 3);
  t.tap(header);
  ok('a different tel: link right away is its own call', t.phone().length === 2 && t.phone()[1].p.link_location === 'header');
  t.wait(2500); t.tap(header);
  ok('the same link after 2 s counts again', t.phone().length === 3);
  t.tap(link('sms:+18594207382', '.mobile-cta-strip'));
  ok('an sms: tap sends no phone_click', t.phone().length === 3);
  t.tap(link('/inspect', 'footer'));
  ok('a normal link sends nothing', t.events.length === 9, t.events.length);
}

console.log('\n2b. inspect-analytics.js does the same on /inspect');
{
  const t = harness('docs/assets/js/inspect-analytics.js');
  const a = link('tel:+18594207382', '.mobile-cta-strip');
  t.tap(a); t.tap(a);
  ok('one phone_click for a double tap, place sticky, page /inspect',
    t.phone().length === 1 && t.phone()[0].p.link_location === 'sticky' && t.phone()[0].p.page_path === '/inspect', t.phone());
  t.tap(link('sms:+18594207382'));
  ok('sms: sends none there either', t.phone().length === 1);
}

console.log('\n2c. no page counts a call twice');
{
  // Run contact-tap.js where inspect-analytics.js is on the page, and run it twice: neither adds a listener.
  const run = (flag, inspect) => {
    let n = 0;
    const win = { gtag: () => {} };
    if (flag) win.__nbdContactTap = 1;
    vm.runInNewContext(read('docs/assets/js/contact-tap.js'), {
      window: win, location: { pathname: '/inspect' }, Date,
      document: { querySelector: () => (inspect ? {} : null), addEventListener: () => { n++; } },
    });
    return n;
  };
  ok('contact-tap.js stands down where inspect-analytics.js loads', run(false, true) === 0 && run(false, false) === 1);
  ok('…and when it already ran on the page', run(true, false) === 0);
}

// ── 3. NBD Pro public pages ──────────────────────────────────────────────────
console.log('\n3. the public NBD Pro pages carry the GA4 tag, the CRM app does not');
const K = require('./lib/src-kit');
const scripts = (rel) => K.parseTags(K.read(rel)).$$('script[src]');
for (const f of ['index', 'pricing', 'playbook', 'sandbox', 'how-to', 'terms']) {
  const tags = scripts('docs/pro/' + f + '.html');
  const loaders = tags.filter((t) => t.attr('src') === '/assets/js/ga-loader.js');
  ok('/pro/' + (f === 'index' ? '' : f) + ' has exactly one GA4 loader for G-8PG7N9Q3DL and the shared init',
    loaders.length === 1 && loaders[0].attr('data-gtag') === URL_OK && loaders[0].has('defer') &&
    tags.some((t) => t.attr('src') === '/assets/js/inline/2a90205f1b.js'));
}
const crm = ['dashboard', 'customer', 'login', 'register', 'portal', 'vault'].filter((f) => fs.existsSync(path.join(ROOT, 'docs/pro/' + f + '.html')));
ok('the CRM app pages (' + crm.join(', ') + ') load no GA4 loader',
  crm.length >= 4 && crm.every((f) => !scripts('docs/pro/' + f + '.html').some((t) => /ga-loader\.js|googletagmanager/.test(t.attr('src') || ''))));

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) { console.log('FAILED:\n  - ' + fails.join('\n  - ')); process.exit(1); }

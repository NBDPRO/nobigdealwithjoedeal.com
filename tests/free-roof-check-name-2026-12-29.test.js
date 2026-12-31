#!/usr/bin/env node
/**
 * free-roof-check-name-2026-12-29.test.js — NBD's free visit is called a
 * "Free Roof Check" (Joe, J-111). Page titles stay as they were ("Leave titles
 * for now"), and another company on NBD Pro keeps its own words.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const DOCS = path.join(ROOT, 'docs');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
let failed = 0;
const ok = (name, pass, extra) => { console.log((pass ? '  ✓ ' : '  ✗ ') + name + (pass || extra === undefined ? '' : ' — ' + JSON.stringify(extra))); if (!pass) failed++; };

console.log('1. the public site');
{
  // Held for Joe or Lincoln: consent wording, legal pages, the giveaway rules, other brands' sites.
  const HELD = /^(pro|admin|sites|dev|free-roof)\/|^(privacy|terms|sms-program)\.html$|^guides\/nbd-pro-playbook\.html$/;
  const bad = [];
  let pages = 0;
  (function walk(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { walk(p); continue; }
      const rel = path.relative(DOCS, p).split(path.sep).join('/');
      if (!rel.endsWith('.html') || HELD.test(rel)) continue;
      pages++;
      const text = fs.readFileSync(p, 'utf8')
        .replace(/<!--[\s\S]*?-->|<(script|style|title)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
      for (const m of text.matchAll(/.{0,50}\bfree (roof |storm |storm damage |hail )?inspections?\b.{0,30}/gi)) {
        if (!/I (agree|consent)|consent/i.test(m[0])) bad.push(rel + ': ' + m[0].trim());
      }
    }
  })(DOCS);
  ok('no public page calls the visit a "free inspection" (' + pages + ' pages)', pages > 250 && bad.length === 0, bad.slice(0, 5));
  const services = fs.readdirSync(path.join(DOCS, 'services')).filter((f) => f.endsWith('.html')).map((f) => read('docs/services/' + f)).join('\n');
  ok('one name: no "Free Storm Damage Roof Check" and the like (Lincoln, 2026-12-30)', !/Free (Storm|Hail)( Damage)? Roof Check/.test(services));
  const pagesKept = fs.readdirSync(path.join(DOCS, 'services')).filter((f) => /^roof-inspection.*\.html$/.test(f));
  ok('the roof inspection search pages keep "Roof Inspection" as the main headline', pagesKept.length >= 15
    && pagesKept.every((f) => /<h1[^>]*>\s*Roof Inspection/.test(read('docs/services/' + f))));
}

console.log('\n2. NBD Pro: NBD says Free Roof Check, another company keeps its words');
{
  const win = {};
  vm.runInNewContext(read('docs/pro/js/booking-events.js'), { window: win, localStorage: { getItem: () => null } });
  const label = (companyName) => win.NBDBooking.options({ companyName, rep: { calcomUsername: 'u', calcomEventSlug: 's' } })[0];
  const nbd = label('No Big Deal Home Solutions'), other = label('Acme Roofing');
  ok('booking picker label', nbd.label === 'Free Roof Check' && nbd.publicLabel === 'Free Roof Check' && other.label === 'Free Roof Inspection', [nbd.label, other.label]);
  ok('booking address unchanged', /\/s$/.test(nbd.url), nbd.url);
}

{
  const S = require(path.join(ROOT, 'functions/job-spine-logic.js'));
  const task = (nbd) => S.stageEntryTask('contacted', 'cash', '2026-12-30', nbd).doc.title;
  ok('the next-step task: Schedule Roof Check for NBD only', task(true) === 'Schedule Roof Check' && task(false) === 'Schedule Inspection', [task(true), task(false)]);
  const H = require(path.join(ROOT, 'functions/homeowner-progress.js'));
  // #3905 (2026-12-30) names the first step by the kind of work, so a gutter customer is not offered a roof check.
  const step = (trade) => H.resolveHomeownerProgress({ stage: 'contacted', trades: [trade] }, {}).steps[0].label;
  ok('the customer page step: Roof Check on a roof job, never "Inspection"', step('roofing') === 'Roof Check' && step('gutters') === 'Gutter visit', [step('roofing'), step('gutters')]);
}

console.log('\n3. server messages');
{
  const G = require(path.join(ROOT, 'functions/guide-copy-logic.js'));
  const T = require(path.join(ROOT, 'functions/storm-tips-logic.js'));
  const E = require(path.join(ROOT, 'functions/estimate-email-logic.js'));
  const P = require(path.join(ROOT, 'functions/portal-moments.js'))._internal;
  const says = (t) => /Free Roof Check/.test(t) && !/free (roof )?inspection/i.test(t);
  ok('guide email', says(JSON.stringify(G.emailHtml({ slug: G.GUIDE_SLUGS[0] }))));
  ok('storm tips email', says(JSON.stringify(T.renderIssue(T.FIRST_ISSUE_ID))));
  ok('estimate email, storm and no-numbers', says(E.buildEstimateSummary({ service: 'storm-damage' })) && says(E.buildEstimateSummary(null)));
  ok('a siding or gutter estimate offers a free visit, not a roof check', ['siding', 'gutters'].every((service) => /schedule a free visit with Joe/.test(E.buildEstimateSummary({ service, range: { min: 1, max: 2 } }))));
  const now = Date.UTC(2026, 11, 29, 17);
  const visit = (title) => P.momentFromAppointment({ source: 'calcom', status: 'booked', leadId: 'L1', bookingId: 'b1', title, startTime: { toMillis: () => now + 1e6 } }, now).inspection;
  ok('a booking named either way still counts as the roof visit; a call does not', visit('Free Roof Inspection') && visit('Free Roof Check') && !visit('15-Minute Question Call'));
}

(async () => {
  const C = await import(require('url').pathToFileURL(path.join(DOCS, 'pro/js/crm-stages.js')).href);
  const label = (nbd) => { globalThis.window = { _isNbdPlatformTenant: () => nbd }; const a = C.actionsForStage('new').find((x) => x.id === 'sched_inspect'); delete globalThis.window; return a.label; };
  ok('the card button: Schedule Roof Check for NBD only', label(true) === 'Schedule Roof Check' && label(false) === 'Schedule Inspection', [label(true), label(false)]);
console.log(failed ? '\nFAILED: ' + failed : '\nall passed');
process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

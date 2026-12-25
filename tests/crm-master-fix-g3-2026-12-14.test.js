/**
 * tests/crm-master-fix-g3-2026-12-14.test.js — CRM master fix list, group 3
 * (P1 reliability and navigation), the items that changed code:
 *
 *   CRM-017  The load pill called a read that was still on its way an error.
 *            Past the grace with no error it now reads "Still loading…";
 *            "Data not loaded" is kept for a read that answered with an error.
 *   CRM-020  An unticked "Remember me" kept the sign-in for one tab only
 *            (browserSessionPersistence), so a second tab or an "Open
 *            customer" link landed on /pro/login. The box is now ticked.
 *   CRM-022  The header and the All tab counted different things (All counted
 *            hidden prospects; a job type outside the five tracks was counted
 *            in no tab). One helper now counts both, and the header says what
 *            the board hides.
 *
 * Zero deps (tests/lib). Run: node tests/crm-master-fix-g3-2026-12-14.test.js
 */
'use strict';
const vm = require('vm');
const K = require('./lib/src-kit');
const T = K.suite('CRM MASTER FIX G3 — load pill, remember me, pipeline counts (2026-12-14)');
const { ok, section } = T;

const BANNER = K.read('docs/pro/js/dashboard-load-status-banner.js');
const DASH = K.read('docs/pro/dashboard.html');
const LOGIN = K.read('docs/pro/login.html');
const PIPE = K.read('docs/pro/js/crm-pipeline.js');

function boot(state) {
  const dom = K.makeDom();
  const clock = K.fakeClock(Date.UTC(2026, 11, 14, 15));
  const ctx = {
    document: dom.document, navigator: { onLine: true, serviceWorker: undefined }, console,
    Date: clock.Date, setTimeout: clock.setTimeout, setInterval: clock.setInterval, clearTimeout: clock.clearTimeout, clearInterval: clock.clearInterval,
    matchMedia: () => ({ matches: false }), URL, location: { href: 'https://x.test/pro/dashboard.html' }, Promise,
  };
  ctx.window = ctx;
  Object.assign(ctx, state || {});
  vm.createContext(ctx);
  vm.runInContext(BANNER, ctx);
  const pill = () => dom.document.getElementById('nbd-load-status');
  const text = () => { const b = pill(); return b ? String(b.textContent || b.innerHTML || '') : ''; };
  return { clock, ctx, pill, text };
}

section('CRM-017: a slow read is "Still loading…", an error is "Data not loaded"');
{
  const slow = boot({ _leadsLoaded: false, _leads: [], _loadLeadsLastError: null });
  slow.clock.tick(13000);
  ok('past the grace with no answer, the pill is up', !!slow.pill());
  ok('…and reads "Still loading…"', /Still loading/.test(slow.text()), slow.text());
  ok('…not "Data not loaded"', !/Data not loaded/.test(slow.text()));
  ok('…and keeps Retry', /Retry/.test(slow.text()));

  const err = boot({ _leadsLoaded: false, _leads: [], _loadLeadsLastError: { code: 'unavailable', message: 'x' } });
  err.clock.tick(1000);
  ok('a read that answered with an error reads "Data not loaded"', /Data not loaded/.test(err.text()), err.text());

  const done = boot({ _leadsLoaded: false, _leads: [], _loadLeadsLastError: null, _loadLeadsExhausted: true });
  done.clock.tick(13000);
  ok('retries used up with no answer reads "Data not loaded"', /Data not loaded/.test(done.text()), done.text());

  const m = DASH.match(/dashboard-load-status-banner\.js\?v=(\d+)/);
  ok('dashboard.html cache-busts the banner past main (v=7)', m && Number(m[1]) >= 10, m && m[1]);
}

section('CRM-020: "Remember me" is ticked by default');
{
  const box = K.parseTags(LOGIN).$$('input#rememberMe');
  ok('login.html has one #rememberMe box', box.length === 1, box.length);
  ok('…ticked by default', box.length === 1 && Object.prototype.hasOwnProperty.call(box[0].attrs, 'checked'));
  const LOGIN_JS = K.read('docs/pro/js/pages/login.js');
  ok('login.js still picks local persistence when it is ticked',
    /rememberMe[\s\S]{0,80}browserLocalPersistence\s*:\s*browserSessionPersistence/.test(LOGIN_JS));
}

section('CRM-022: one count for the header, the tabs and All');
{
  const src = 'var window = {};\n' + PIPE.slice(PIPE.indexOf('const _TRACKS'), PIPE.indexOf('function renderLeads('))
    + '\nreturn { counts: _pipelineCounts, note: _pipelineCountsNote, win: window };';
  const api = new Function(src)();
  const jobStages = new Set(['contract', 'install', 'closed']);
  const opts = { normalize: (s) => s || 'new', isJobStage: (s) => jobStages.has(s), isSnoozed: (l) => !!l.snoozed };
  const book = [
    { id: 'a', jobType: '', stage: 'new' },
    { id: 'b', jobType: 'insurance', stage: 'contract' },
    { id: 'c', jobType: 'cash', stage: 'install' },
    { id: 'd', jobType: 'finance', stage: 'new', snoozed: true },
    { id: 'e', jobType: 'replacement', stage: 'new' },
    { id: 'f', jobType: 'service', stage: 'new', isProspect: true },
  ];
  const c = api.counts(book, opts);
  ok('customers excludes prospects', c.customers === 5 && c.prospects === 1, JSON.stringify(c));
  ok('All tab equals the header customer count', c.tabs.simple === c.customers, c.tabs.simple);
  ok('blank job type counts under Insurance', c.tabs.insurance === 2, c.tabs.insurance);
  ok('cash and finance each count once', c.tabs.cash === 1 && c.tabs.finance === 1);
  ok('a hidden prospect is not counted in its track tab', c.tabs.service === 0);
  ok('a job type outside the tracks is counted as otherType', c.otherType === 1);
  ok('Jobs counts post-contract stages across tracks', c.tabs.jobs === 2, c.tabs.jobs);
  ok('snoozed is counted', c.snoozed === 1);

  const shown = api.counts(book, Object.assign({ showProspects: true }, opts));
  ok('with prospects shown, All and the track tab include them', shown.tabs.simple === 6 && shown.tabs.service === 1);
  ok('…and customers still excludes them', shown.customers === 5);

  const note = api.note(c, 4, {});
  ok('the note says what each number counts and what the board hides', note === [
    '5 customers, each counted once (archived and deleted ones are not counted).',
    'This tab shows 4 of them; a customer with more than one open job gets a card for each.',
    'Hidden from the board: 1 prospect, 1 snoozed.',
    'Tabs count by job type; Jobs counts signed and later stages, so it overlaps the others.',
    '1 with another job type show only under All.',
  ].join(' '), note);
  ok('helper is exported for the console', typeof api.win.nbdPipelineCounts === 'function');

  // renderLeads is a plain script tied to live DOM state; one shape check that
  // it feeds the tabs, the snoozed note and the hover text from the helper.
  ok('renderLeads uses the helper for the tabs, the snoozed note and the hover text',
    /_counts\s*=\s*_pipelineCounts\(all[\s\S]*_counts\.tabs\[k\][\s\S]*snoozed \(hidden\)[\s\S]*_subLineEl\.title\s*=\s*_pipelineCountsNote\(/.test(PIPE));
  const v = (DASH.match(/crm-pipeline\.js\?v=(\d+)/g) || []).map((s) => Number(s.split('=')[1]));
  ok('both crm-pipeline.js tags cache-bust past main (v=61)', v.length === 2 && v.every((n) => n >= 64), v.join(','));
}

T.done();

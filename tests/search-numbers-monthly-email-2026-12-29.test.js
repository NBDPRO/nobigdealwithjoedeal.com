/**
 * tests/search-numbers-monthly-email-2026-12-29.test.js: Google search numbers in the monthly marketing email
 * (functions/search-numbers.js, wired in marketing-report.js; switch SEARCH_NUMBERS_ENABLED, off).
 *
 *   1. off, or no property saved: nothing is asked of Google and the email is the same bytes as before;
 *   2. what is asked: read-only scope, the company's own property, finished days, the same days of both months;
 *   3. refused, broken or empty: one plain line, never zeros;
 *   4. searches are strangers' words: escaped, capped in length and count, personal-looking ones dropped.
 * Synthetic data only; Google is never called. Run: node tests/search-numbers-monthly-email-2026-12-29.test.js
 */
'use strict';
const path = require('path');
const Module = require('module');
const ROOT = path.join(__dirname, '..');
let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + label); } else { failed++; console.log('  ✗ ' + label + (detail !== undefined ? '  -- ' + JSON.stringify(detail).slice(0, 300) : '')); }
}
// marketing-report.js needs firebase / resend at module scope (website-page-revenue's test stubs the same five).
const logged = [];
const origLoad = Module._load;
let auth = null;
Module._load = function (request) {
  if (request === './integrations/heartbeat') return { onSchedule: (_o, fn) => fn };
  if (request === 'firebase-functions/params') return { defineSecret: () => ({ value: () => '' }) };
  if (request === 'firebase-functions/v2') return { logger: { info() {}, warn: (...a) => logged.push(a), error: (...a) => logged.push(a) } };
  if (request === 'firebase-admin/firestore') return { getFirestore: () => null, Timestamp: { fromDate: (d) => d } };
  if (request === 'resend') return { Resend: function () {} };
  if (request === 'google-auth-library') return { GoogleAuth: function (o) { auth = o; this.getClient = async () => ({ request: async (x) => { auth.asked = x; return { data: {} }; } }); } };
  return origLoad.apply(this, arguments);
};
const S = require(path.join(ROOT, 'functions/search-numbers.js'));
const MR = require(path.join(ROOT, 'functions/marketing-report.js'))._test;

const NOV = Date.UTC(2026, 10, 1);
const db = (profile) => ({ doc: (p) => ({ get: async () => ({ exists: p === 'companyProfile/co' && !!profile, data: () => profile }) }) });
const day = (m, d) => '2026-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0');
const row = (k, c, i) => ({ keys: [k], clicks: c, impressions: i });
/** A stand-in for Google: finished days up to Nov `last`, and the rows given per call. */
function google(o) {
  const asked = [];
  S._setRequest(async (x) => {
    asked.push(x);
    if (o.fail) throw Object.assign(new Error('User does not have sufficient permission for site ' + x.url), { response: { status: 403 } });
    const dim = x.data.dimensions[0], now = x.data.startDate === '2026-11-01';
    if (dim === 'date') return { data: { rows: o.days || [] } };
    return { data: { rows: (dim === 'query' ? (now ? o.q1 : o.q0) : (now ? o.p1 : o.p0)) || [] } };
  });
  return asked;
}
const base = { totalLeads: 0, bySource: {}, byUtm: {}, acks: 0, followUps: 0, funnelStarts: 0, funnelCompletes: 0, funnelAbandons: 0, recoveries: 0, crmStages: {}, stormCount: 0, pageRevenue: null };
const mail = (s) => MR.reportHtml('November 2026', Object.assign({}, base, s === undefined ? {} : { searchNumbers: s }));
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

(async () => {
  console.log('1. off');
  const ON = { searchConsoleProperty: 'sc-domain:example.com' };
  {
    const asked = google({});
    delete process.env.SEARCH_NUMBERS_ENABLED;
    ok('switch off: null, and Google is not asked', (await S.gather(db(ON), 'co', NOV)) === null && asked.length === 0);
    process.env.SEARCH_NUMBERS_ENABLED = 'yes';
    ok('only the word true switches it on', (await S.gather(db(ON), 'co', NOV)) === null);
    process.env.SEARCH_NUMBERS_ENABLED = 'true';
    ok('on, no property saved: null, not asked', (await S.gather(db({}), 'co', NOV)) === null && (await S.gather(db(null), 'co', NOV)) === null && (await S.gather(db({ searchConsoleProperty: '' }), 'co', NOV)) === null && asked.length === 0);
    ok('the email is then the same bytes as without this section', mail(null) === mail(undefined) && !/Google/.test(mail(null)));
  }

  console.log('2. what is asked, and the comparison');
  {
    const days = [];
    for (let d = 1; d <= 31; d++) days.push(row(day(10, d), 2, 100));
    for (let d = 1; d <= 28; d++) days.push(row(day(11, d), 3, 110));
    const asked = google({ days,
      q1: [row('roof repair near me', 9, 300), row('Roof  Repair Near Me', 1, 20), row('metal roof', 4, 50)], q0: [row('roof repair near me', 5, 200)],
      p1: [row('https://example.com/roofing?x=5135550100', 7, 90), row('https://example.com/roofing#top', 1, 1), row('https://example.com/', 5, 80)], p0: [row('https://example.com/roofing', 2, 10)] });
    const r = await S.gather(db(ON), 'co', NOV);
    ok('every call goes to this property\'s search analytics and nowhere else', asked.length === 5 && asked.every((x) => x.method === 'POST' && x.url === 'https://www.googleapis.com/webmasters/v3/sites/sc-domain%3Aexample.com/searchAnalytics/query'));
    ok('finished days only, the same days of both months', r.from === '2026-11-01' && r.to === '2026-11-28' && r.beforeFrom === '2026-10-01' && r.beforeTo === '2026-10-28' && asked.every((x) => x.data.dataState === 'final'), r);
    ok('totals add up those days', r.clicks === 84 && r.clicksBefore === 56 && r.shown === 3080 && r.shownBefore === 2800, r);
    ok('one search typed two ways is one line, with last month\'s clicks beside it', r.queries[0].key === 'roof repair near me' && r.queries[0].clicks === 10 && r.queries[0].clicksBefore === 5 && r.queries[1].clicksBefore === null, r.queries);
    ok('pages are paths: no query string, one line per page', r.pages.map((p) => p.key + ':' + p.clicks).join() === '/roofing:8,/:5' && r.pages[0].clicksBefore === 2, r.pages);
    const h = mail(r);
    ok('the email says the dates, the totals and the change', /Google search, Nov 1 to Nov 28/.test(h) && /Compared with Oct 1 to Oct 28/.test(h) && />84</.test(h) && /up 50%/.test(h) && />3,080</.test(h) && /not listed/.test(h));
    ok('the rest of the email is untouched', h.replace(S.html(r, esc), '') === mail(null));
    const feb = google({ days: [row('2026-03-31', 1, 1), row('2026-02-10', 1, 1)] });
    const m = await S.gather(db(ON), 'co', Date.UTC(2026, 2, 1));
    ok('a longer month never reads past the end of the one before', m.beforeTo === '2026-02-28' && feb[0].data.startDate === '2026-02-01');
    google({ days: [row('2027-01-05', 1, 1)] });
    ok('January is compared with December', (await S.gather(db(ON), 'co', Date.UTC(2027, 0, 1))).beforeFrom === '2026-12-01');
    S._setRequest(null);
    await S.gather(db(ON), 'co', NOV);
    ok('signs in as the functions\' own account, with the read-only scope alone', auth && auth.scopes.join() === 'https://www.googleapis.com/auth/webmasters.readonly' && Object.keys(auth).sort().join() === 'asked,scopes');
  }

  console.log('3. refused, broken, empty');
  {
    google({ fail: true }); logged.length = 0;
    const r = await S.gather(db(ON), 'co', NOV), h = mail(r);
    ok('refused: the email plus one plain line', r.state === 'unavailable' && h.replace(S.html(r, esc), '') === mail(null) && (S.html(r, esc).match(/<p/g) || []).length === 1 && /could not be read this month/.test(h));
    ok('the log carries the status, not the property or Google\'s message', JSON.stringify(logged).indexOf('403') > 0 && !/example|permission/.test(JSON.stringify(logged)), logged);
    google({ days: [row(day(10, 3), 5, 5)] });
    ok('no finished day last month: says so, no zeros', (await S.gather(db(ON), 'co', NOV)).state === 'none' && /had no search numbers/.test(mail({ state: 'none' })));
    const asked = google({});
    ok('a property Search Console would not use is not sent to Google', (await S.gather(db({ searchConsoleProperty: 'https://example.com/?a=b' }), 'co', NOV)).state === 'unavailable' && (await S.gather(db({ searchConsoleProperty: { a: 1 } }), 'co', NOV)).state === 'unavailable' && asked.length === 0);
    ok('both kinds of property are accepted', S.cleanProperty('sc-domain:example.com') && S.cleanProperty(' https://www.example.com/ ') === 'https://www.example.com/' && !S.cleanProperty('example.com') && !S.cleanProperty('https://example.com'));
  }

  console.log('4. strangers\' words');
  {
    const bad = ['513 555 0100', 'roofer (513) 555-0100', '5 1 3 5 5 5 0 1 0 0', '５１３５５５０１００', 'pat@example.com', 'pat at example dot com', '12 sample st', '1200 north sample ridge road cincinnati', '4 o\'neil ct', '1234 elm', '1234 elm grove', '99 ky 715', 'p.o. box 12', 'https://bad.example/x', 'www.bad.example', 'apt 4 roof leak'];
    ok('phone, email, web address, street address: dropped', bad.every(S.looksPersonal), bad.filter((x) => !S.looksPersonal(x)));
    const good = ['roof repair near me', '30 year shingles', '2000 sq ft roof cost', '26 gauge metal roof', '5 inch gutters', 'roof replacement 2026', 'roofers in cincinnati', '10 best roofers', 'storm damage roof'];
    ok('ordinary roofing searches stay', good.every((x) => !S.looksPersonal(x)), good.filter(S.looksPersonal));
    const many = Array.from({ length: 300 }, (_, i) => row('roof idea ' + String.fromCharCode(97 + (i % 26)) + 'x'.repeat(i % 7) + String.fromCharCode(97 + Math.floor(i / 26)), 1, i));
    google({ days: [row(day(11, 30), 1, 1)], q1: [row('<img src=x onerror=alert(1)> & "roof"', 90, 900), row('w'.repeat(500), 80, 800), row('a\u0000b\u202ec', 70, 700), row('see evil.example', 60, 600), row('513-555-0100 roof', 999, 9999), null, row('', 5, 5)].concat(many),
      p1: [row('https://example.com/<b>x</b>', 5, 5), row('not a url', 9, 9)] });
    const r = await S.gather(db(ON), 'co', NOV), h = S.html(r, esc);
    ok('at most ten searches, each at most 80 characters', r.queries.length === 10 && r.queries.every((q) => q.key.length <= 80));
    ok('escaped, no tag gets through, control characters gone', !/<img|<b>/.test(h) && /&lt;img src=x onerror=alert\(1\)&gt; &amp; &quot;roof&quot;/.test(h) && r.queries.some((q) => q.key === 'a b c'), r.queries.map((q) => q.key));
    ok('a web name in a search cannot turn into a link', h.indexOf('evil.example') === -1 && h.indexOf('evil.&#8203;example') > 0);
    ok('the busiest one was a phone number and it is not in the email', h.indexOf('0100') === -1 && h.indexOf('9,999') === -1);
  }

  const REG = require(path.join(ROOT, 'functions/flags-registry.js'));
  const f = REG.FLAGS.find((x) => x.name === 'SEARCH_NUMBERS_ENABLED');
  ok('registered, off unless the word true, shipped dark', !!f && f.kind === 'enabled' && f.dark === true && f.file === 'search-numbers.js');
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });

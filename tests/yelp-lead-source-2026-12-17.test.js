#!/usr/bin/env node
/**
 * tests/yelp-lead-source-2026-12-17.test.js
 *
 * Yelp is a lead source again (Joe, 2026-12-16: "Yelp is on"). #3461 had folded
 * Yelp into Other on 2026-12-12; this suite pins the undo, board-wide, for lead
 * SOURCES (the speed-to-lead reply channel is #3497's, review platforms are not
 * sources and stay as they are):
 *
 *   1. the three dashboard source pickers offer Yelp (qaSource, bulk edit, Add/Edit lead);
 *   2. a lead stored as 'Yelp' reads as Yelp: numbers-logic normalises it to Yelp,
 *      Yelp is a paid source with its own spend key, and the two bootstraps no
 *      longer rewrite it to 'Other' on load;
 *   3. spend saved under 'yelp' loads as Yelp's (numbers-data.js, in a vm);
 *   4. the owner's confirmed source: Yelp is one of the Lead Source Fixer's
 *      answers, with its own spend key and no legacy fold; Catch-up offers it;
 *      the Monday digest has the same list; the agent's lead_sources counts it;
 *   5. firestore.rules: the confirmedSource pattern accepts 'yelp' and is exactly
 *      the Lead Source Fixer's list (evaluated here as a regex, emulator-free;
 *      the emulator side is tests/firestore-rules.confirmed-source.test.js);
 *   6. Thursday maps "found you on Yelp" to Yelp; the lead-source normaliser
 *      script maps 'yelp' to Yelp; a Yelp customer's document draft is COPY
 *      (sent inside Yelp), never a one-click email;
 *   7. nothing is migrated: reading never writes.
 *
 * Synthetic data only. Run: node tests/yelp-lead-source-2026-12-17.test.js
 */
'use strict';
const path = require('path');
const vm = require('vm');
const { read, stripJsComments, parseTags, suite } = require('./lib/src-kit');

const { ok, section, done } = suite('Yelp is a lead source again (2026-12-17)');
const ROOT = path.join(__dirname, '..');
const N = require(path.join(ROOT, 'docs/pro/js/numbers-logic.js'));
const FIXER = require(path.join(ROOT, 'docs/pro/js/lead-source-fixer.js'));
const CATCHUP = require(path.join(ROOT, 'docs/pro/js/catchup-logic.js'));
const DIGEST = require(path.join(ROOT, 'functions/owner-weekly-digest-logic.js'));
const AGENT = require(path.join(ROOT, 'functions/agent-mcp-logic.js'));
const THU = require(path.join(ROOT, 'functions/integrations/thursday-logic.js'));
const DL = require(path.join(ROOT, 'functions/doc-drafts-logic.js'));

(async () => {
  section('1. the dashboard source pickers offer Yelp');
  {
    const dom = parseTags(read('docs/pro/dashboard.html'));
    const opts = (sel) => dom.$$(sel + ' option').map((o) => (o.attr('value') != null ? o.attr('value') : o.text.trim()));
    for (const sel of ['#qaSource', '#bulkSourceSelect', '#lSource']) {
      const list = opts(sel);
      ok(sel + ' offers Yelp, right after Thumbtack', list.indexOf('Yelp') !== -1 && list.indexOf('Yelp') === list.indexOf('Thumbtack') + 1, JSON.stringify(list));
    }
    ok('control: the pickers were found (each has Door Knock)', ['#qaSource', '#bulkSourceSelect', '#lSource'].every((s) => opts(s).indexOf('Door Knock') !== -1));
  }

  section('2. a stored Yelp lead reads as Yelp');
  {
    ok('numbers-logic: Yelp (any case or spacing) normalises to Yelp, not Other', N.normalizeSource('Yelp') === 'Yelp' && N.normalizeSource('  yelp ') === 'Yelp' && N.normalizeSource('YELP') === 'Yelp');
    ok('control: Other is still Other', N.normalizeSource('other') === 'Other');
    ok('Yelp is a paid source again, with the spend key yelp', N.PAID_SOURCES.indexOf('Yelp') !== -1 && N.spendKey('Yelp') === 'yelp' && N.isPaidSource('Yelp', { months: {} }));
    const sep = Date.parse('2026-09-10T15:00:00Z');
    const rows = N.sourceTable([{ id: 'y1', source: 'Yelp', createdAt: sep }, { id: 'o1', source: 'Other', createdAt: sep }], { spend: { months: { '2026-09': { yelp: 25000 } } } }).rows;
    const yelp = rows.find((r) => r.source === 'Yelp'), other = rows.find((r) => r.source === 'Other');
    ok('the lead-source table keeps Yelp and Other apart, with Yelp\'s spend on Yelp', !!yelp && yelp.leads === 1 && yelp.spendCents === 25000 && !!other && other.leads === 1 && !other.spendCents, JSON.stringify(rows));
    // The two bootstraps read leads straight from Firestore; #3461 rewrote source 'Yelp' to 'Other' there.
    const dash = stripJsComments(read('docs/pro/js/dashboard-bootstrap.module.js'));
    const cust = stripJsComments(read('docs/pro/js/customer-bootstrap.module.js'));
    ok('dashboard-bootstrap no longer rewrites a Yelp source on load', !/yelp/i.test(dash));
    ok('customer-bootstrap no longer rewrites a Yelp source on load', !/yelp/i.test(cust));
  }

  section('3. Yelp spend loads as Yelp\'s');
  {
    const writes = [];
    const win = {
      _user: { uid: 'OWNER' }, _userClaims: { companyId: 'OWNER' }, db: {},
      doc: (...p) => p.slice(1).join('/'),
      getDoc: async () => ({ exists: () => true, data: () => ({ months: { '2026-09': { yelp: 20000, other: 5000 } } }) }),
      setDoc: async (ref, data) => { writes.push({ ref, data }); },
      serverTimestamp: () => 'TS',
    };
    const sb = { window: win, console: { log() {}, warn() {}, error() {} }, Date, Math, JSON, Object, Promise };
    vm.createContext(sb);
    vm.runInContext(read('docs/pro/js/numbers-data.js'), sb);
    const s = await win.NBDNumbersData.loadSpend({ force: true });
    ok('loaded spend keeps yelp and other apart', s.months['2026-09'].yelp === 20000 && s.months['2026-09'].other === 5000, JSON.stringify(s));
    ok('reading wrote nothing (no migration)', writes.length === 0);
    await win.NBDNumbersData.saveSpendMonth('2026-10', 'yelp', 1234);
    ok('a Yelp spend save is one merge patch under yelp', writes.length === 1 && JSON.stringify(writes[0].data.months) === '{"2026-10":{"yelp":1234}}', JSON.stringify(writes[0] && writes[0].data.months));
    await win.NBDNumbersData.saveSpendMonth('2026-10', 'other', 500);
    ok('an Other spend save no longer zeroes a yelp key', writes.length === 2 && JSON.stringify(writes[1].data.months) === '{"2026-10":{"other":500}}', JSON.stringify(writes[1] && writes[1].data.months));
  }

  section('4. Yelp as the owner\'s confirmed source');
  {
    ok('the Lead Source Fixer offers Yelp, labelled Yelp', FIXER.isValidSource('yelp') && FIXER.labelOf('yelp') === 'Yelp' && FIXER.SOURCE_KEYS.length === 18);
    ok('an answer of yelp is a real patch', (FIXER.answerPatch('yelp', '', 'u1', 'TS') || {}).confirmedSource === 'yelp');
    ok('Yelp ad spend is entered and read under yelp', FIXER.SPEND_KEY.yelp === 'yelp' && String(FIXER.spendKeysOf('yelp')) === 'yelp' && FIXER.spendKeysOf('other') === null);
    ok('no legacy fold is left: a stored yelp reads as yelp', JSON.stringify(FIXER.LEGACY_SOURCE) === '{}' && JSON.stringify(FIXER.LEGACY_SPEND_KEY) === '{}' && FIXER.sourceOf('yelp') === 'yelp');
    const rep = FIXER.buildReport([{ id: 'a', confirmedSource: 'yelp' }], { byLead: { a: 60000 }, unlinkedCents: 0 }, { '2026-11': { yelp: 20000 } }, { fromMonth: '2026-11', toMonth: '2026-11' });
    const yr = rep.rows.find((r) => r.key === 'yelp');
    ok('the report gives Yelp its own row: $600 collected on $200 of ads is $3 per ad dollar', !!yr && yr.collectedCents === 60000 && yr.spendCents === 20000 && yr.perAdDollar === 3);
    const offered = CATCHUP.SOURCES.map((s) => s.key);
    ok('Catch-up offers Yelp, and only keys the fixer accepts', offered.indexOf('yelp') !== -1 && offered.every((k) => FIXER.isValidSource(k)), JSON.stringify(offered));
    ok('the Monday digest has the fixer\'s list, Yelp included', JSON.stringify(DIGEST.SOURCES) === JSON.stringify(FIXER.SOURCES) && DIGEST.sourceOf('yelp') === 'yelp');
    const now = Date.parse('2026-12-17T16:00:00Z');
    const r = AGENT.leadSources([{ id: 'y', name: 'Zed', stage: 'new', source: 'Yelp', confirmedSource: 'yelp', createdAt: new Date(now - 2 * 86400000).toISOString() }], [], now, 90);
    ok('the agent\'s lead_sources counts a yelp answer as yelp, not Other or unconfirmed', r.confirmed_sources.length === 1 && r.confirmed_sources[0].source === 'yelp' && r.unconfirmed_leads === 0 && !!r.sources[0] && r.sources[0].source === 'Yelp', JSON.stringify(r));
  }

  section('5. firestore.rules accepts yelp (pattern evaluated here)');
  {
    const rules = read('firestore.rules');
    const m = /src\.matches\('(\^\([a-z_|]+\)\$)'\)/.exec(rules);
    ok('the confirmedSource pattern is found', !!m);
    const re = new RegExp(m ? m[1] : '^$');
    ok('it accepts yelp', re.test('yelp'));
    ok('…and refuses near misses (Yelp, yelp with a space, yelpx)', !re.test('Yelp') && !re.test('yelp ') && !re.test('yelpx'));
    ok('its keys are exactly the Lead Source Fixer\'s, both ways', m && JSON.stringify(m[1].slice(2, -2).split('|').sort()) === JSON.stringify(FIXER.SOURCE_KEYS.slice().sort()));
  }

  section('6. Thursday, the normaliser script, document drafts');
  {
    ok('Thursday: "found you on Yelp" is a Yelp lead', THU.mapHeardAboutToSource('found you on Yelp') === 'Yelp' && THU.mapHeardAboutToSource('yelp') === 'Yelp' && THU.CANONICAL_SOURCES.indexOf('Yelp') !== -1);
    ok('Thursday: control, Thumbtack and Google still map', THU.mapHeardAboutToSource('Thumbtack') === 'Thumbtack' && THU.mapHeardAboutToSource('saw you on google') === 'Google');
    // The script writes prod with --apply, so it is never required here: its CANON table is read and run in a vm.
    const canonSrc = /const CANON = (\{[\s\S]*?\n\});/.exec(read('scripts/normalize-lead-source.js'));
    const CANON = canonSrc ? vm.runInNewContext('(' + canonSrc[1] + ')') : {};
    ok('normalize-lead-source.js maps yelp to Yelp (not Other)', CANON.yelp === 'Yelp' && CANON.thumbtack === 'Thumbtack');
    const lead = (o) => Object.assign({ email: 'pat@example.test', firstName: 'Pat' }, o);
    ok('a Yelp customer\'s draft is COPY (reached inside Yelp), even with an email on file', DL.channelFor(lead({ source: 'Yelp' })) === 'copy' && DL.isMarketplaceSource(lead({ leadSource: 'yelp_leads' })));
    ok('control: an ordinary customer with an email is one-click email', DL.channelFor(lead({ source: 'Website' })) === 'email');
  }

  done();
})().catch((e) => { console.error(e); process.exit(1); });

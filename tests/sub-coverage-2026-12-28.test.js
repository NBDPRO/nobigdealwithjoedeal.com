#!/usr/bin/env node
/*
 * sub-coverage-2026-12-28.test.js: the rules of the subcontractor coverage warning (flag subCoverage),
 * docs/pro/js/sub-coverage.js. No browser: the screen has its own suite, sub-coverage-ui-2026-12-28.test.js, and
 * who may write what is in firestore-rules.sub-paperwork.test.js. Every company, sub and amount is made up.
 * Run: node tests/sub-coverage-2026-12-28.test.js
 */
'use strict';
const K = require('./lib/src-kit');
const { ok, section, done } = K.suite('Sub coverage, the rules');
const L = require('../docs/pro/js/sub-coverage.js');

const ASK = L.askOf({ glLimitCents: 100000000, named: ['Sample Shingle Co', 'Example Roofing LLC'], waiver: true, workersComp: true, tell: 'Sample Shingle Co' });
const GOOD = { name: 'Bravo Crew', glLimitCents: 100000000, wcExpiry: '2027-06-01', coverageNamed: ['Sample Shingle Co', 'Example Roofing LLC'], coverageWaiver: true, coverageToldOn: '2027-03-01' };
const DAY = '2027-03-10';
const keys = (over, ask, day) => L.gapsOf(Object.assign({}, GOOD, over), ask || ASK, day || DAY).map((g) => g.key).join();
const text = (over) => L.gapsOf(Object.assign({}, GOOD, over), ASK, DAY).map((g) => g.text).join(' ');

section('Nothing asked, nothing said');
ok('no settings: no gaps, no chip, no line, even for a sub with nothing on file', L.gapsOf({ name: 'x' }, L.askOf(null), DAY).length === 0 && L.chipOf({ name: 'x' }, L.askOf(undefined), DAY) === null && L.lineOf([]) === '');
ok('junk settings read as not asked', !L.asks(L.askOf({ glLimitCents: '1,000,000', named: 'Sample', waiver: 'yes', workersComp: 1, tell: 5 })));
ok('no sub: nothing', L.gapsOf(null, ASK, DAY).length === 0);

section('A sub who meets it');
ok('no gaps', keys() === '');
ok('the chip says so', L.chipOf(GOOD, ASK, DAY).state === 'ok');
ok('a higher limit is fine', keys({ glLimitCents: 200000000 }) === '');
ok('a name in other capitals or punctuation is the same name', keys({ coverageNamed: ['SAMPLE SHINGLE CO.', 'example roofing, llc'] }) === '');

section('Where a sub falls short');
ok('the limit is a cent too low', keys({ glLimitCents: 99999999 }) === 'limit');
ok('it says both amounts', /limit is \$500,000\. You ask for \$1,000,000/.test(text({ glLimitCents: 50000000 })), text({ glLimitCents: 50000000 }));
ok('no limit on file is not read as zero or as fine', keys({ glLimitCents: null }) === 'limit' && /not on file/.test(text({ glLimitCents: undefined })));
ok('a name not confirmed is named', keys({ coverageNamed: ['Sample Shingle Co'] }) === 'named' && /^Example Roofing LLC is not confirmed/.test(text({ coverageNamed: ['Sample Shingle Co'] })));
ok('two names read as a sentence', /^Sample Shingle Co and Example Roofing LLC are not confirmed/.test(text({ coverageNamed: null })), text({ coverageNamed: null }));
ok("workers' comp missing, ended before the job, or exempt", keys({ wcExpiry: '' }) === 'wc' && keys({ wcExpiry: '2027-03-09' }) === 'wc' && keys({ wcExempt: true }) === 'wc');
ok("workers' comp that ends the day the job starts still covers it", keys({ wcExpiry: DAY }) === '');
ok('it is judged on the job\'s day, not today', keys({ wcExpiry: '2027-06-01' }, ASK, '2027-07-01') === 'wc');
ok('no waiver', keys({ coverageWaiver: false }) === 'waiver' && keys({ coverageWaiver: 'yes' }) === 'waiver');
ok('nobody told yet, or a day that is not a day', keys({ coverageToldOn: null }) === 'told' && keys({ coverageToldOn: '2027-02-30' }) === 'told');
ok('a bare sub: every one of them, once each', L.gapsOf({ name: 'x' }, ASK, DAY).map((g) => g.key).join() === 'limit,wc,named,waiver,told');
ok('the line on a job is one line', L.lineOf(L.gapsOf({ name: 'x', coverageNamed: ['Example Roofing LLC'] }, ASK, DAY)) === "⚠ Insurance: limit not on file · no workers' comp · Sample Shingle Co not on the policy · no waiver of subrogation · Sample Shingle Co not told");
ok('only what is asked is checked', L.gapsOf({ name: 'x' }, L.askOf({ tell: 'Sample Shingle Co' }), DAY).map((g) => g.key).join() === 'told');

section('Typing a limit');
for (const [v, c] of [['1,000,000', 100000000], ['$1000000', 100000000], ['1m', 100000000], ['1.5 million', 150000000], ['500k', 50000000], ['', null]]) ok(JSON.stringify(v) + ' is ' + c, L.parseLimit(v) === c, String(L.parseLimit(v)));
for (const v of ['1000', 'one million', '1,000,000 per', '-5', '99999999999m', '1e9']) ok(JSON.stringify(v) + ' is refused', Number.isNaN(L.parseLimit(v)));

section('What a save writes');
{
  const c = L.cleanSub({ limit: '1,000,000', named: ['Sample Shingle Co', 'Someone Else'], waiver: true, toldOn: '2027-03-01' }, ASK);
  ok('the four fields, and never a name nobody asked for', c.ok && JSON.stringify(c.fields) === JSON.stringify({ glLimitCents: 100000000, coverageNamed: ['Sample Shingle Co'], coverageWaiver: true, coverageToldOn: '2027-03-01' }), JSON.stringify(c));
  ok('only what is asked is written, so an old answer is not wiped', JSON.stringify(L.cleanSub({}, L.askOf({ waiver: true })).fields) === '{"coverageWaiver":false}');
  ok('a bad limit or day stops the save', !L.cleanSub({ limit: '1000' }, ASK).ok && !L.cleanSub({ limit: '1m', toldOn: 'soon' }, ASK).ok);
  ok('every field is one the rules bound', L.FIELDS.every((f) => K.read('firestore.rules').includes("'" + f + "'")) && Object.keys(c.fields).every((f) => L.FIELDS.includes(f)));
  const a = L.cleanAsk({ limit: '1m', named: ' Sample Shingle Co \n\nsample shingle co.\nExample Roofing LLC', tell: ' Sample Shingle Co ', waiver: true });
  ok('the company\'s list: trimmed, no blank, no double', a.ok && a.ask.named.join('|') === 'Sample Shingle Co|Example Roofing LLC' && a.ask.tell === 'Sample Shingle Co' && a.ask.workersComp === false, JSON.stringify(a));
  ok('five names, a long name or a bad limit are refused', !L.cleanAsk({ named: 'a\nb\nc\nd\ne' }).ok && !L.cleanAsk({ named: 'x'.repeat(81) }).ok && !L.cleanAsk({ limit: 'lots' }).ok);
  ok('all blank clears it', !L.asks(L.cleanAsk({}).ask));
}

section('This repo is public');
{
  const src = K.read('docs/pro/js/sub-coverage.js');
  ok('no program or maker is named, and no required limit is written down', !/tamko|gaf\b|iko\b/i.test(src) && !/glLimitCents:\s*\d/.test(src));
}
done();

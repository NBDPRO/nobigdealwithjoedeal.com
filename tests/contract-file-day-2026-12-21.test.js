'use strict';
/**
 * tests/contract-file-day-2026-12-21.test.js — SWP-024 (Grok's J-006 sweep).
 *
 * A Roofing Contract made on the evening of Dec 20 ET was saved as
 * Roofing-Contract-2026-12-21.pdf: the file name took the UTC date
 * (toISOString). Joe, 2026-12-20: name the file for the day the customer
 * signed. NBDDocGen._fileDay() gives the company's own day (Settings time
 * zone, else the device's); the generated copy carries the day it was made,
 * and an in-person signing renames the document row for the day it was signed.
 */
const { read, loadInVm, suite } = require('./lib/src-kit');

const T = suite('\nSWP-024 — document file names carry the company\'s day, and the signed day once signed');
const { ok } = T;

function gen(zone) {
  const ctx = loadInVm(['docs/pro/js/document-generator.js'], {
    _companyProfile: {},
    NBDCompanyTimeZone: zone === undefined ? undefined : { current: () => zone },
    document: { addEventListener() {}, querySelector() { return null; }, getElementById() { return null; } },
    addEventListener() {},
  });
  return ctx.NBDDocGen;
}

T.section('1. the day');
const evening = new Date('2026-12-21T02:30:00Z');   // 9:30 PM ET on Dec 20
const ny = gen('America/New_York');
ok('9:30 PM ET on Dec 20 is Dec 20 for an Eastern company (was 2026-12-21)', ny._fileDay(evening) === '2026-12-20', ny._fileDay(evening));
ok('a Pacific company the same instant: Dec 20 too', gen('America/Los_Angeles')._fileDay(evening) === '2026-12-20');
ok('the shape is YYYY-MM-DD', /^\d{4}-\d{2}-\d{2}$/.test(ny._fileDay(new Date())));
ok('a bad zone falls back to the device day, never throws', /^\d{4}-\d{2}-\d{2}$/.test(gen('Not/A_Zone')._fileDay(evening)));
ok('no zone helper loaded: the device day', /^\d{4}-\d{2}-\d{2}$/.test(gen(undefined)._fileDay(evening)));
ok('a bad date reads as today, never "Invalid Date"', /^\d{4}-\d{2}-\d{2}$/.test(ny._fileDay(new Date('nope'))));

T.section('2. where it is used');
const src = read('docs/pro/js/document-generator.js');
ok('no document file name is built from a UTC date any more', !/toISOString\(\)\.split\('T'\)\[0\] \+ '\.pdf'/.test(src));
ok('both file names (in-browser and server-rendered) use the company day', (src.match(/this\._fileDay\(new Date\(\)\) \+ '\.pdf'/g) || []).length === 2);
const at = src.indexOf('onPersistFinalized: async');
const fin = at < 0 ? '' : src.slice(at, src.indexOf('_signedSaved = true', at));
ok('an in-person signing renames the row for the signed day', /_fileDay\(_signedAt\)/.test(fin) && /filename: _signedFilename/.test(fin), fin.slice(0, 200));

T.done();

/**
 * tests/hail-real-reports-2026-12-27.test.js
 *
 * The report feed ignores a "hail only, inside this box" request and sends
 * every report in the country. The nightly check believed it: a 136 mph gust
 * in Vermont was saved as 136 in hail on 197 customers. Locks: only real hail,
 * of a believable size, close to the address counts, in the nightly check and
 * in the lookup behind storm proof; a feed that fails is never "no hail"; and
 * the clean-up script touches only impossible marks and can be undone.
 *
 * Pure Node, no network. Run: node tests/hail-real-reports-2026-12-27.test.js
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');

const ROOT = path.join(__dirname, '..');
const FN = path.join(ROOT, 'functions');
let passed = 0, failed = 0;
function ok(name, cond, extra) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (extra !== undefined ? '\n      ' + JSON.stringify(extra) : '')); }
}

// firebase stand-ins, so the real cron and the real lookup run here
class Stamp {}
const log = { warn: [], error: [], info: [] };
let world = [];
const stubs = {
  'firebase-functions/v2': { logger: { warn: (...a) => log.warn.push(a), error: (...a) => log.error.push(a), info: (...a) => log.info.push(a) } },
  'firebase-functions/v2/https': { onCall: (o, h) => ({ h }), HttpsError: class extends Error { constructor(c, m) { super(m); this.code = c; } } },
  'firebase-functions/params': { defineSecret: (n) => ({ name: n, value: () => '__unset__' }) },
  'firebase-admin/firestore': {
    FieldValue: { serverTimestamp: () => new Stamp() }, FieldPath: { documentId: () => '__name__' },
    getFirestore: () => ({ collection: () => { const q = { orderBy: () => q, limit: () => q, startAfter: () => q, get: async () => ({ size: world.length, docs: world.map((l) => ({ id: l.id, data: () => l.data, ref: { update: async (u) => { l.update = u; } } })) }) }; return q; } }),
  },
  './heartbeat': { onSchedule: (o, h) => ({ h }) },
  '../storm-history': { refreshStormHistory: async () => { refreshed++; throw new Error('a bad night'); } },
};
let refreshed = 0;
const realLoad = Module._load;
Module._load = function (r, ...rest) { return Object.prototype.hasOwnProperty.call(stubs, r) ? stubs[r] : realLoad.call(this, r, ...rest); };

const H = require(path.join(FN, 'integrations', 'iem-hail.js'));
const { lookupHail } = require(path.join(FN, 'integrations', 'hail.js'));
const { hailMatchCron } = require(path.join(FN, 'integrations', 'hail-cron.js'));
const { buildStormProof } = require(path.join(FN, 'storm-proof-logic.js'));
const S = require(path.join(ROOT, 'scripts', 'clear-wrong-hail-marks.js'));

const HOME = { lat: 39.1, lng: -84.5 };
const NOW = Date.now();
const when = (daysAgo) => new Date(NOW - daysAgo * 86400000).toISOString().slice(0, 16) + ':00Z';
const rep = (typetext, magf, unit, lat, lng, daysAgo) => ({ geometry: { coordinates: [lng, lat] }, properties: { typetext, magf, magnitude: String(magf), unit, valid: when(daysAgo), source: 'Trained Spotter', remark: '' } });
// What the feed really sends, whatever was asked for.
const GUST_VT = rep('NON-TSTM WND GST', 136, 'mph', 44.52, -72.8, 2);
const NEAR_WIND = rep('TSTM WND GST', 70, 'mph', 39.101, -84.501, 3);
const NEAR_SNOW = rep('SNOW', 4.5, 'Inch', 39.1, -84.5, 4);
const FAR_HAIL = rep('HAIL', 2, 'Inch', 39.4, -84.9, 5);
const NEAR_HAIL = rep('HAIL', 1.25, 'Inch', 39.1015, -84.5015, 20);
const NOISE = [GUST_VT, NEAR_WIND, NEAR_SNOW, FAR_HAIL];
let asked = [];
const feed = (features) => { global.fetch = async (url) => { asked.push(String(url)); return { ok: true, status: 200, json: async () => ({ features }) }; }; };

(async () => {
  console.log('\nWHAT COUNTS AS HAIL');
  const near = (f, radiusMi = 3) => H.hailNear(f, { ...HOME, radiusMi });
  ok('the Vermont gust is not hail', near([GUST_VT], 5000).length === 0);
  ok('wind and snow at the front door are not hail', near([NEAR_WIND, NEAR_SNOW]).length === 0);
  ok('2 in hail 30 miles off is too far', near([FAR_HAIL]).length === 0 && near([FAR_HAIL], 50).length === 1);
  const hit = near(NOISE.concat(NEAR_HAIL));
  ok('real hail close by counts, with its own size, time and distance', hit.length === 1 && hit[0].sizeInches === 1.25 && hit[0].at === NEAR_HAIL.properties.valid && hit[0].distanceMi < 0.3, hit);
  ok('a size no hailstone has ever had is dropped, and so is a missing one', near([rep('HAIL', 13, 'Inch', 39.1, -84.5, 1), rep('HAIL', '', 'Inch', 39.1, -84.5, 1)]).length === 0);
  ok('junk rows do not break it', near([null, {}, { properties: { typetext: 'HAIL' } }]).length === 0 && near(null).length === 0);

  console.log('\nASKING THE FEED');
  const CITIES = { OH: [39.96, -83.0], KY: [38.25, -85.76], IN: [39.77, -86.16], TX: [29.76, -95.37], CO: [39.74, -104.99], FL: [25.76, -80.19], MN: [44.98, -93.27], ME: [43.66, -70.26], WA: [47.61, -122.33], MI: [46.54, -87.4], NY: [40.71, -74.0], OK: [35.47, -97.52], LA: [29.95, -90.07], CA: [32.72, -117.16], AK: [61.22, -149.9], HI: [21.31, -157.86], PR: [18.47, -66.11] };
  const missed = Object.keys(CITIES).filter((k) => !H.statesNear(CITIES[k][0], CITIES[k][1], 3).includes(k));
  ok('every test city finds its own state', missed.length === 0, missed);
  ok('downtown Cincinnati asks for Ohio and Kentucky', ['OH', 'KY'].every((k) => H.statesNear(HOME.lat, HOME.lng, 3).includes(k)), H.statesNear(HOME.lat, HOME.lng, 3));
  asked = []; feed(NOISE.concat(NEAR_HAIL));
  await H.fetchIemHail(HOME.lat, HOME.lng, 3, 730);
  ok('two years is read in pieces, each with a state filter', asked.length === 6 && asked.every((u) => /&states=[A-Z]{2}(,[A-Z]{2})*$/.test(u)), asked);
  asked = [];
  ok('outside the US: no request, no hail', (await H.fetchIemHail(51.5, -0.12, 3, 90)).length === 0 && asked.length === 0);
  // a full answer is a cut-off one: the hail sits in the part that was cut
  asked = [];
  const full = Array.from({ length: H.FEED_CAP }, () => NEAR_SNOW);
  global.fetch = async (url) => { const n = asked.push(url); return { ok: true, json: async () => ({ features: n === 1 ? full : n === 2 ? [NEAR_HAIL] : [] }) }; };
  const split = await H.fetchIemHail(HOME.lat, HOME.lng, 3, 90);
  ok('an answer at the feed\'s limit is read again in halves', asked.length === 3 && split.length === 1, asked.length);
  global.fetch = async () => ({ ok: false, status: 503 });
  let err = null; try { await H.fetchIemHail(HOME.lat, HOME.lng, 3, 90); } catch (e) { err = e; }
  ok('a feed that is down throws, it never reads as "no hail"', err && /503/.test(err.message));

  console.log('\nSTORM PROOF AND THE HAIL LOOKUP');
  feed(NOISE);
  let r = await lookupHail(HOME.lat, HOME.lng, 3, 365);
  let proof = buildStormProof({ ...HOME, leadId: 'L', hits: r.hits, provider: r.provider });
  ok('wind and far-away reports verify nothing', r.count === 0 && r.maxSizeInches === 0 && proof.verified === false, r);
  feed(NOISE.concat(NEAR_HAIL));
  r = await lookupHail(HOME.lat, HOME.lng, 3, 365);
  proof = buildStormProof({ ...HOME, leadId: 'L', hits: r.hits, provider: r.provider });
  ok('hail at the address still verifies, at its real size', proof.verified === true && proof.maxSizeInches === 1.25 && proof.strongestHit.sizeInches === 1.25, proof);

  console.log('\nTHE NIGHTLY CHECK');
  const lead = (id, data) => ({ id, data: { ...HOME, userId: 'u', companyId: 'c', ...data } });
  world = [lead('a'), lead('b'), lead('gone', { deleted: true })];
  asked = []; feed(NOISE);
  await hailMatchCron.h({});
  ok('no hail near them: checked, and no mark is written', world[0].update && !('hailHit' in world[0].update) && !('hailHit' in world[1].update), world[0].update);
  ok('it re-reads the Roof Check history once, and a failure there does not stop the check', refreshed === 1 && log.warn.some((w) => /stormHistory/.test(w[0])), refreshed);
  ok('customers in the same states share one request', asked.length === 1, asked.length);
  ok('a deleted customer is not touched', !world[2].update);
  world = [lead('a')]; feed(NOISE.concat(NEAR_HAIL));
  await hailMatchCron.h({});
  ok('real hail within reach is marked at its real size', world[0].update.hailHit && world[0].update.hailHit.sizeInches === 1.25 && world[0].update.hailHit.at === NEAR_HAIL.properties.valid, world[0].update);
  world = [lead('a')]; global.fetch = async () => ({ ok: false, status: 503 });
  await hailMatchCron.h({});
  ok('feed down: the customer is not stamped as checked, so the next run tries again', !world[0].update && log.warn.some((w) => /503/.test(w[0])));

  console.log('\nCLEARING THE WRONG MARKS');
  const mark = (v) => ({ mapValue: { fields: { sizeInches: v, foundAt: { timestampValue: '2026-12-26T15:00:00Z' }, source: { stringValue: 'noaa' } } } });
  const store = {};
  const put = (id, company, hailHit) => { store[id] = { name: id, updateTime: 't1', fields: { companyId: { stringValue: company } } }; if (hailHit) store[id].fields.hailHit = hailHit; };
  put('wrong', 'c', mark({ integerValue: '136' })); put('raced', 'c', mark({ integerValue: '800' }));
  put('real', 'c', mark({ doubleValue: 1.25 })); put('none', 'c'); put('other', 'd', mark({ doubleValue: 96.5 }));
  let writes = 0;
  const api = {
    list: async () => JSON.parse(JSON.stringify(Object.values(store))),
    get: async (n) => JSON.parse(JSON.stringify(store[n])),
    patch: async (n, fields, t) => { if (store[n].updateTime !== t) return { ok: false, status: 400 }; writes++; if (fields.hailHit) store[n].fields.hailHit = fields.hailHit; else delete store[n].fields.hailHit; store[n].updateTime = 't2'; return { ok: true, status: 200 }; },
  };
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'hail-')), 'b.json');
  const quiet = () => {};
  const before = JSON.stringify(store);
  const dry = await S.clearMarks({ rest: 'p', company: '', backup: file, apply: false }, api, quiet);
  ok('a dry run finds the impossible marks and writes nothing', dry.entries.length === 3 && writes === 0 && JSON.stringify(store) === before && JSON.parse(fs.readFileSync(file, 'utf8')).entries.length === 3);
  ok('--company keeps it to one company', S.plan(Object.values(store), 'c').clear.length === 2 && S.plan(Object.values(store), 'c').kept === 1);
  let stop = null; try { await S.clearMarks({ rest: 'p', company: 'c', backup: file, apply: true, expect: 9 }, api, quiet); } catch (e) { stop = e; }
  ok('a different count than expected stops before any write', stop && writes === 0);
  const list0 = api.list; api.list = async () => { const d = await list0(); store.raced.updateTime = 't9'; return d; };
  await S.clearMarks({ rest: 'p', company: 'c', backup: file, apply: true, expect: 2 }, api, quiet);
  ok('the wrong mark is gone; the real one and the other company\'s stay', !store.wrong.fields.hailHit && !!store.real.fields.hailHit && !!store.other.fields.hailHit);
  ok('a customer saved since the read is skipped', !!store.raced.fields.hailHit);
  let kept = null; try { await S.clearMarks({ rest: 'p', company: 'c', backup: file, apply: false }, api, quiet); } catch (e) { kept = e; }
  ok('a finished run\'s backup is never written over', kept && JSON.parse(fs.readFileSync(file, 'utf8')).entries.some((e) => e.cleared));
  await S.rollback({ rest: 'p', rollback: file, apply: true }, api, quiet);
  ok('undo puts back exactly what was there', JSON.stringify(store.wrong.fields.hailHit) === JSON.stringify(mark({ integerValue: '136' })));
  delete store.wrong.fields.hailHit; store.wrong.fields.hailHit = mark({ doubleValue: 1 });
  await S.rollback({ rest: 'p', rollback: file, apply: true }, api, quiet);
  ok('undo never writes over a newer mark', store.wrong.fields.hailHit.mapValue.fields.sizeInches.doubleValue === 1);
  let bad = 0; [['--rest', 'p'], ['--rest', 'p', '--backup', 'f', '--apply'], ['--backup', 'f'], ['--rest', 'p', '--backup', 'f', '--yolo']].forEach((x) => { try { S.parseArgs(x); } catch (_) { bad++; } });
  ok('it refuses to run without a project, a backup file and an expected count', bad === 4, bad);
  ok('the script and the check share one size limit', S.MAX_HAIL_IN === H.MAX_HAIL_IN);

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

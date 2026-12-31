/**
 * tests/property-facts-2026-12-29.test.js
 *
 * "Property facts" on a customer card (flag propertyFacts, off):
 *   - only the two sources cleared for use are asked, and only what each needs
 *     is sent;
 *   - the city's permits are matched to the right house, and never called roof
 *     permits; "none" is only said after a whole answer;
 *   - every fact prints its source and day; a failure reads "not checked" and
 *     is not kept;
 *   - off, another company, a missing lead: refused before any request;
 *   - no owner name anywhere, nothing written to the lead.
 *
 * Answers are fixtures in the documented formats (the hosts are not reachable
 * from the test machine). Run: node tests/property-facts-2026-12-29.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');

let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? ' — ' + JSON.stringify(detail) : '')); }
}

const logs = [];
let world = null, limited = [];
class HttpsError extends Error { constructor(c, m) { super(m); this.code = c; } }
const fakes = {
  'firebase-functions/v2/https': { onCall: (o, h) => Object.assign(h, { opts: o }), HttpsError },
  'firebase-functions/v2': { logger: { info: (...a) => logs.push(a), warn: (...a) => logs.push(a), error: (...a) => logs.push(a) } },
  'firebase-admin/firestore': { getFirestore: () => world, Timestamp: { fromMillis: (n) => ({ ms: n }) } },
  './shared': { callableRateLimit: async (r, n, max) => { limited.push([n, max]); } },
  './handlers/_shared': { CORS_ORIGINS: [] },
};
const Module = require('module');
const realLoad = Module._load;
Module._load = function (r) { return fakes[r] || realLoad.apply(this, arguments); };
const P = require(path.join(ROOT, 'functions/property-facts-logic.js'));
const F = require(path.join(ROOT, 'functions/property-facts.js'));

const zone = (a) => ({ features: a ? [{ attributes: a }] : [] });
const X = { FLD_ZONE: 'X', ZONE_SUBTY: 'AREA OF MINIMAL FLOOD HAZARD', SFHA_TF: 'F' };
const permit = (o) => Object.assign({ permitnum: '2020P00001', description: 'Repair', issueddate: '2020-05-04T00:00:00.000', originaladdress1: '100 W EXAMPLE AV' }, o);

(async () => {
  console.log('\nThe address');
  const sp = (s) => { const p = P.streetParts(s); return p && [p.number, p.dir, p.core, p.suffix].join('|'); };
  ok('people and the city write the same street differently', sp('100 West Example Avenue') === '100|W|EXAMPLE|AV' && sp('100 W EXAMPLE AV') === '100|W|EXAMPLE|AV' && sp('24 W. Mc Micken Ave') === sp('24 W MCMICKEN AV'));
  ok('a unit is dropped, a name made of a direction word is kept', sp('5 Oak St Apt 4') === '5||OAK|ST' && sp('5 Oak St #4') === '5||OAK|ST' && sp('9 North') === '9||NORTH|');
  ok('no house number, or anything odd, is no address', [null, '', 'Oak St', "1' OR 1=1 --", '12 Oak; DROP', 'x'.repeat(200)].every((s) => !P.streetParts(s)));
  const pl = (o) => P.leadPlace(o).cincinnati;
  ok('Cincinnati, Ohio only', pl({ address: '1 A St, Cincinnati, OH 45202' }) && pl({ address: '1 A St', city: 'cincinnati' }) && !pl({ address: '1 A St, Mason, OH' }) && !pl({ address: '1 Cincinnati Ave, Lebanon, OH' }) && !pl({ address: '1 A St, Covington, KY' }) && !pl({ address: '1 A St' }));

  console.log('\nThe permits');
  const st = P.streetParts('100 W Example Ave');
  const rows = [
    permit({ permitnum: '2023P1', issueddate: '2023-01-02T00:00:00.000', originaladdress1: '100 E EXAMPLE AV' }),
    permit({ permitnum: '2022P1', issueddate: '2022-01-02T00:00:00.000', originaladdress1: '100 W EXAMPLE ST' }),
    permit({ permitnum: '2021P1', issueddate: '2021-01-02T00:00:00.000', description: 'HVAC' }),
    permit({ permitnum: '2019P1', issueddate: '2019-01-02T00:00:00.000', description: 'Alteration' }),
    permit({ permitnum: '2012P1', issueddate: '2012-01-02T00:00:00.000', description: 'New Building' }),
    permit({ permitnum: '2018P1', issueddate: undefined }),
  ];
  const read = P.readPermits(rows, st);
  ok('the newest building work at this house: not the next street, not HVAC', read.work.number === '2019P1' && read.work.date === '2019-01-02' && read.built.number === '2012P1', read);
  const bare = P.streetParts('100 W Example');
  ok('no street type: fine with one that fits, asked for with two', P.readPermits([rows[3]], bare).work.number === '2019P1' && P.readPermits(rows, bare).unclear === true);
  let threw = 0;
  for (const bad of [{ error: true }, null, Array.from({ length: P.PERMIT_LIMIT }, () => permit())]) { try { P.readPermits(bad, st); } catch (e) { threw++; } }
  ok('an odd answer, or one that may be cut off, is never read as "none"', threw === 3);

  console.log('\nThe flood zone');
  const fl = (a) => P.readFlood(zone(a));
  ok('high risk', fl({ FLD_ZONE: 'AE', ZONE_SUBTY: 'FLOODWAY', SFHA_TF: 'T' }).text === 'Zone AE, high-risk flood area' && fl({ FLD_ZONE: 'AE', SFHA_TF: 'T' }).high === true);
  ok('outside it, shaded, levee, not studied, not mapped', fl(X).text === 'Zone X, outside the high-risk flood area' && /moderate/.test(fl({ FLD_ZONE: 'X', ZONE_SUBTY: '0.2 PCT ANNUAL CHANCE FLOOD HAZARD', SFHA_TF: 'F' }).text) && /levee/.test(fl({ FLD_ZONE: 'X', ZONE_SUBTY: 'AREA WITH REDUCED FLOOD RISK DUE TO LEVEE', SFHA_TF: 'F' }).text) && /not studied/.test(fl({ FLD_ZONE: 'D', SFHA_TF: 'F' }).text) && fl(null).text === 'No FEMA flood zone mapped at this spot');
  let e1 = 0; try { P.readFlood({ error: { code: 500 } }); } catch (e) { e1++; }
  ok('an error sent as a good answer is an error', e1 === 1);

  console.log('\nThe callable');
  const run = async (o) => {
    o = o || {};
    const store = o.store || {}, seen = [], sets = [];
    const lead = o.lead === undefined ? { userId: 'u', companyId: 'co', firstName: 'Pat', lastName: 'Sample', phone: '5135550100', address: '100 W Example Ave, Cincinnati, OH 45202', lat: 39.12345678, lng: -84.5 } : o.lead;
    world = { doc: (p) => ({
      get: async () => {
        if (/^feature_flags\/_default/.test(p)) return { exists: true, data: () => ({ propertyFacts: o.flag !== false }) };
        if (/^feature_flags/.test(p)) return { exists: false };
        if (/^leads\//.test(p)) return { exists: !!lead, data: () => lead };
        return { exists: !!store[p], data: () => store[p] };
      },
      set: async (d) => { sets.push(p); store[p] = d; },
    }) };
    const was = global.fetch, now = Date.now;
    global.fetch = async (u, opt) => {
      seen.push([u, opt]);
      const flood = u.startsWith('https://hazards.fema.gov/');
      if ((flood && o.floodDown) || (!flood && o.permitsDown)) throw new Error('timeout');
      return { ok: true, json: async () => (flood ? zone(X) : rows) };
    };
    if (o.now) Date.now = () => o.now;
    let out, err;
    try { out = await F.propertyFacts({ auth: o.auth === undefined ? { uid: 'u', token: { companyId: 'co' } } : o.auth, data: { leadId: o.leadId || 'l1' } }); } catch (e) { err = e.code; } finally { global.fetch = was; Date.now = now; }
    return { out, err, seen, sets, store };
  };
  const T = Date.UTC(2026, 11, 29, 17);
  const a = await run({ now: T });
  const val = (r, l) => (r.out.rows.find((x) => x.label.startsWith(l)) || {});
  ok('two requests, to the two cleared hosts, short and with no redirect', a.seen.length === 2 && a.seen.every(([u, opt]) => P.HOSTS.includes(new URL(u).host) && opt.redirect === 'error' && opt.signal), a.seen.map((s) => s[0]));
  const sent = a.seen.map((s) => decodeURIComponent(s[0].replace(/\+/g, ' '))).join(' ');
  ok('FEMA gets the pin, the city the house number; no name, phone or street', /-84\.5,39\.12345678/.test(sent) && sent.includes("starts_with(originaladdress1, '100 ')") && !/example|\bpat\b|sample|5135550100/i.test(sent));
  ok('each fact has its source and day', val(a, 'Flood').source === P.FLOOD_SOURCE && val(a, 'Flood').checked === '2026-12-29' && val(a, 'Last repair').value === 'Jan 2, 2019, alteration, 2019P1' && val(a, 'Last repair').source === P.PERMIT_SOURCE);
  ok('a permit is never called a roof permit', /may not be the roof/.test(val(a, 'Last repair').note) && !a.out.rows.some((r) => /roof/i.test(r.label + r.value)));
  ok('year built, size, lot and last sale say outside coverage', val(a, 'Year built').value === 'Outside coverage for now');
  ok('kept for the company, with an end date and no address in it', a.sets.length === 1 && /^companies\/co\/propertyFacts\/[0-9a-f]{40}$/.test(a.sets[0]) && a.store[a.sets[0]].expireAt.ms === T + 30 * 86400000 && !/example|39\.12/i.test(JSON.stringify(a.store)));
  const b = await run({ now: T + 86400000, store: a.store });
  ok('the next look uses it and still shows the day it was read', b.seen.length === 0 && b.sets.length === 0 && val(b, 'Flood').checked === '2026-12-29');
  ok('after 30 days it is read again', (await run({ now: T + 31 * 86400000, store: a.store })).seen.length === 2);
  const c = await run({ now: T, permitsDown: true });
  ok('one source down: "not checked", the other still shown', val(c, 'Building permits').value === 'Not checked, try again later' && val(c, 'Flood').value.startsWith('Zone X'));
  ok('…and it is asked again next time', (await run({ now: T + 1000, store: c.store })).seen.length === 1);
  const d = await run({ lead: { userId: 'u', address: '5 Oak St, Mason, OH 45040' }, auth: { uid: 'u', token: {} } });
  ok('elsewhere with no pin: outside coverage, no request, nothing kept', d.seen.length === 0 && d.sets.length === 0 && /Outside coverage/.test(val(d, 'Building permits').value) && /No map pin/.test(val(d, 'Flood').value));
  const refused = [await run({ flag: false }), await run({ auth: null }), await run({ lead: null }), await run({ lead: { userId: 'x', companyId: 'other', address: '1 A St' } }), await run({ leadId: '../companies/co' })];
  ok('off, signed out, no lead, another company, a bad id: refused with no request', refused.map((r) => r.err).join() === 'failed-precondition,unauthenticated,not-found,not-found,invalid-argument' && refused.every((r) => r.seen.length === 0 && r.sets.length === 0), refused.map((r) => r.err));
  ok('limited to 60 an hour, App Check on', limited.length > 0 && limited.every((l) => l[0] === 'propertyFacts' && l[1] === 60) && F.propertyFacts.opts.enforceAppCheck === true);
  ok('no other host can be asked', ['http://hazards.fema.gov/x', 'https://hazards.fema.gov.evil.test/', 'https://169.254.169.254/'].every((u) => { try { P.allowed(u); return false; } catch (e) { return true; } }));
  ok('the logs hold no address or name', !/example|sample|39\.12|-84/i.test(JSON.stringify(logs)) && logs.length > 0);
  ok('nothing asks for, returns or prints an owner', !/owner/i.test(sent + JSON.stringify(a.out)));

  console.log('\nThe card');
  const mk = (tag) => ({ tag, kids: [], hidden: false, attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, appendChild(k) { this.kids.push(k); }, replaceChildren(...k) { this.kids = k; }, addEventListener(t, f) { this['on' + t] = f; }, insertAdjacentElement(w, n) { this.after = n; }, set innerHTML(v) { throw new Error('innerHTML'); } });
  const text = (n) => (n.textContent || '') + ' ' + (n.kids || []).map(text).join(' ');
  const meta = mk('div'), asked = [];
  const win = { _customerId: 'l1', _functions: {}, _httpsCallable: (f, n) => async (x) => { asked.push([n, x]); return { data: { rows: win.rows } }; }, rows: [{ label: 'L <b>', value: 'V', high: true, note: 'N', source: 'S', checked: '2026-12-29' }] };
  const doc = { querySelector: (s) => (s === '.customer-meta' ? meta : null), getElementById: () => meta.after || null, createElement: mk };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'docs/pro/js/property-facts.js'), 'utf8'), { window: win, document: doc, Date });
  win.NBDPropertyFacts.render(); win.NBDPropertyFacts.render();
  const box = meta.after, btn = box.kids[0], out = box.kids[1];
  ok('one button, closed, and nothing asked before the tap', btn.textContent === 'Property facts' && btn.type === 'button' && out.hidden === true && asked.length === 0);
  btn.onclick(); await new Promise((r) => setTimeout(r, 5));
  ok('a tap asks for this customer and prints each fact with its source and day, as text', JSON.stringify(asked) === '[["propertyFacts",{"leadId":"l1"}]]' && /L <b>\s+V\s+N\s+S, read Dec 29, 2026/.test(text(out).replace(/\s+/g, ' ')), text(out));
  btn.onclick(); win._customerId = 'l2'; await new Promise((r) => setTimeout(r, 5));
  ok('an answer for a customer no longer open is dropped', /Looking it up/.test(text(out)));

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) process.exit(1);
})();

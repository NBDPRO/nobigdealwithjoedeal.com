/**
 * tests/yard-sign-codes-2026-12-29.test.js
 *
 * A code per yard sign (flag yardSignCodes, off), and the two storm extras
 * (flag stormAlertExtras, off):
 *   - the code is random, one shape everywhere, and the printed sheet and the
 *     scan endpoint give nothing away about the job;
 *   - a lead that carries a code is credited to that sign's placement; a lead
 *     from the shared code is credited exactly as before;
 *   - a scan is counted for the placement that is out, with nothing stored
 *     about who scanned;
 *   - with the flag off the Yard Signs view, the sign's saved fields, the public
 *     page and the storm alert are what they were;
 *   - the alert's past customer count, and the FEMA line: declared / none /
 *     not checked.
 *
 * Run: node -r <firebase stub> tests/yard-sign-codes-2026-12-29.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? ' — ' + JSON.stringify(detail) : '')); }
}

// firebase packages are not needed for any rule here.
const Module = require('module');
const realLoad = Module._load;
let world = {}; // what getFirestore() returns
const INC = (n) => ({ __inc: n });
const stubs = Object.create(null); // module name as required -> fake
Module._load = function (r, parent, isMain) {
  if (r === 'firebase-functions/v2/https') return { onRequest: (o, h) => h, onCall: (o, h) => h, HttpsError: class extends Error {} };
  if (r === 'firebase-functions/v2') return { logger: { info() {}, warn() {}, error() {} } };
  if (r === 'firebase-functions/params') return { defineSecret: (n) => ({ name: n, value: () => '' }) };
  if (r === 'firebase-admin/firestore') return { getFirestore: () => world, FieldValue: { increment: INC, serverTimestamp: () => 'TS' }, Timestamp: {}, FieldPath: {} };
  if (r === 'resend' || r === 'twilio') return { Resend: class {} };
  if (stubs[r]) return stubs[r];
  return realLoad.call(this, r, parent, isMain);
};

const L = require(path.join(ROOT, 'docs/pro/js/yard-signs-logic.js'));
const C = require(path.join(ROOT, 'docs/pro/js/yard-sign-codes.js'));
const Qr = require(path.join(ROOT, 'docs/pro/js/qr-code.js'));
const S = require(path.join(ROOT, 'functions/yard-sign-code-logic.js'));
let limited = [];
stubs['./integrations/upstash-ratelimit'] = { httpRateLimit: async (req, res, ns, n) => { limited.push([ns, n]); return req.ok !== false; } };
const Scan = require(path.join(ROOT, 'functions/yard-sign-scan.js'));
const Bridge = require(path.join(ROOT, 'functions/lead-bridge-logic.js'));
const Fema = require(path.join(ROOT, 'functions/fema-declarations.js'));
const SO = require(path.join(ROOT, 'functions/storm-outreach-logic.js'));

const DAY = 86400000, T = Date.UTC(2026, 11, 1, 15);
const A = 'YSABCDEFGH23', B = 'YSZZZZZZZZ99';

(async () => {
  console.log('\nThe code');
  ok('every byte makes a letter the pattern accepts', Array.from({ length: 256 }, (_, b) => C.codeFrom(new Uint8Array(10).fill(b))).every((c) => S.SIGN_CODE_RE.test(c)));
  ok('all 32 letters are used evenly', new Set(Array.from({ length: 256 }, (_, b) => C.codeFrom(new Uint8Array(10).fill(b)))).size === 32);
  ok('one expression on the server and in the CRM', String(L.SIGN_CODE_RE) === String(S.SIGN_CODE_RE));
  const red = JSON.parse(read('firebase.json')).hosting;
  const r = [].concat(red)[0].redirects.find((x) => x.source === '/y/:code');
  ok('the printed address goes to the roof check page with the code as the campaign', r && r.type === 302 && r.destination === '/roof-health-report?utm_source=yard-sign&utm_medium=print&utm_campaign=:code' && C.urlFor(A) === 'https://nobigdealwithjoedeal.com/y/' + A);
  const qr = Qr.encode(C.urlFor(A), { ecl: 'H' });
  ok('the QR fits at the highest error correction, small enough to scan from the street', qr.ecl === 'H' && qr.version <= 6, qr.version);
  const sheet = C.sheetHtml(A, Qr.svg(C.urlFor(A), { ecl: 'H' }));
  ok('the sheet holds the QR and the code, no address, name or script', sheet.includes('<svg') && sheet.includes(A) && !/<script|Main St|customer/i.test(sheet));

  console.log('\nCrediting a lead');
  const signs = [
    { id: 's1', code: A, leadId: 'job1', placedAt: T - 40 * DAY, status: 'picked_up', pickedUpAt: T - 20 * DAY, lat: 39.1, lng: -84.5 },
    { id: 's2', code: A, leadId: 'job2', placedAt: T - 10 * DAY, status: 'out', lat: 39.3, lng: -84.2 },
    { id: 's3', placedAt: T - 10 * DAY, status: 'out', lat: 39.1, lng: -84.5 },
  ];
  const lead = (o) => Object.assign({ utmSource: 'yard-sign', createdAt: T, lat: 39.1, lng: -84.5 }, o);
  ok('a coded lead goes to the sign that is out with that code, not the nearest sign', L.attributeLead(lead({ utmCampaign: A }), signs).signId === 's2');
  ok('…and to the earlier placement when it came in then', L.attributeLead(lead({ utmCampaign: A, createdAt: T - 30 * DAY }), signs).signId === 's1');
  ok('…between two placements, to the last one before it', L.attributeLead(lead({ utmCampaign: A, createdAt: T - 15 * DAY }), signs).signId === 's1');
  ok('a coded lead with no map location is still credited', L.attributeLead(lead({ utmCampaign: A, lat: null, lng: null }), signs).signId === 's2');
  ok('a removed sign gets nothing: back to the nearest', L.attributeLead(lead({ utmCampaign: B }), signs.concat({ id: 'x', code: B, deleted: true, placedAt: T - DAY })).signId === 's3');
  const shared = L.attributeLead(lead({ utmCampaign: 'storm-2026' }), signs);
  ok('a shared-code lead is credited to the nearest sign, as before', shared.signId === 's3' && shared.miles === 0 && !('byCode' in shared));
  ok('a code under any other source is ignored', L.signCodeOf({ utmSource: 'card', utmCampaign: A }) === '');
  ok('a code goes out again only when every placement is over', C.reusable(signs, null, L).length === 0 &&
    C.reusable([signs[0]], null, L)[0].code === A && C.reusable([Object.assign({}, signs[0], { deleted: true })], null, L).length === 0);

  console.log('\nThe lead source');
  const map = (d) => Bridge.mapPublicLeadToLead({ collection: 'inspect_leads', sourceId: 'x', ownerUid: 'o', companyId: 'o', data: Object.assign({ name: 'A B', phone: '5135550100', address: '1 Main St', source: '/inspect' }, d) });
  const coded = map({ utm_source: 'yard-sign', utm_campaign: A });
  ok('a coded request is a Yard sign lead and keeps its code', coded.source === 'Yard sign' && coded.utmCampaign === A && L.isYardSignSource(coded));
  ok('the shared code and every other request keep the source they had', [{}, { utm_source: 'yard-sign', utm_campaign: 'storm-2026' }, { utm_source: 'card', utm_campaign: A }].every((d) => map(d).source === 'Website — Inspection / Storm tool'));
  ok('the Lead sources screen suggests its yard sign answer for it', JSON.stringify(require(path.join(ROOT, 'docs/pro/js/lead-source-fixer.js')).intakeSuggest(coded)) === '["yard_sign"]');

  console.log('\nCounting a scan');
  const writes = [];
  let queries = 0;
  const rows = signs.map((s) => Object.assign({ companyId: 'co1' }, s));
  const db = (list) => ({
    collection: () => ({ where: (f, op, v) => ({ limit: () => ({ get: async () => { queries++; return { docs: list.filter((x) => x[f] === v).map((x) => ({ id: x.id, data: () => x })) }; } }) }) }),
    doc: (p) => ({ set: async (d, o) => writes.push([p, d, o]) }),
  });
  await Scan._test.recordScan(db(rows), A.toLowerCase(), T);
  ok('one is added to the sign that is out now, in the owner-only numbers', writes.length === 1 && writes[0][0] === 'companies/co1/owner_numbers/yard_sign_scans' && writes[0][1].bySign.s2.__inc === 1 && writes[0][2].merge === true, writes);
  ok('nothing about the visitor, job or address is stored', JSON.stringify(Object.keys(writes[0][1]).sort()) === '["bySign","updatedAt"]');
  queries = 0;
  for (const bad of ['', null, 'storm-2026', 'YS../../x', { a: 1 }, A + 'X']) await Scan._test.recordScan(db(rows), bad, T);
  ok('a malformed code is dropped before any read', queries === 0 && writes.length === 1);
  await Scan._test.recordScan(db(rows), B, T);
  await Scan._test.recordScan(db(rows.concat({ id: 'z', code: A, companyId: 'co2', placedAt: T - DAY, status: 'out' })), A, T);
  await Scan._test.recordScan(db([{ id: 'z', code: A, companyId: 'a/b', placedAt: T - DAY, status: 'out' }]), A, T);
  ok('an unknown code, a code two companies claim, or a bad company id counts nothing', writes.length === 1);
  ok('a sign logged for next week is not out yet', Scan._test.pickPlacement([{ id: 'f', companyId: 'c', status: 'out', placedAt: T + 7 * DAY }, { id: 'p', companyId: 'c', status: 'picked_up', placedAt: T - 9 * DAY }], T).id === 'p');
  world = db(rows);
  const post = async (req) => { const out = {}; const res = { set() {}, status(c) { out.code = c; return res; }, json(b) { out.body = b; }, end() { out.ended = true; } }; await Scan.yardSignScanned(Object.assign({ method: 'POST', headers: {} }, req), res); return out; };
  const answers = [await post({ body: { code: A } }), await post({ body: { code: B } }), await post({ body: { code: 'nope' } }), await post({})];
  ok('the caller gets the same empty 204 for a real, an unknown and a bad code', new Set(answers.map((a) => JSON.stringify(a))).size === 1 && answers[0].code === 204 && !answers[0].body && writes.length === 2);
  queries = 0; limited = [];
  const blocked = await post({ ok: false, body: { code: A } });
  ok('limited to 20 per IP before anything is read', JSON.stringify(limited) === '[["signscan:ip",20]]' && queries === 0 && writes.length === 2 && blocked.code === undefined);

  console.log('\nThe public page');
  const visit = (search) => {
    const calls = [], store = {};
    const win = { location: { search }, nbdPublicFunctionsBase: () => 'https://fn.test' };
    const ctx = {
      window: win, URLSearchParams, console, JSON, Object, String,
      sessionStorage: { getItem: (k) => store[k] || null, setItem: (k, v) => { store[k] = v; } },
      fetch: (u, o) => { calls.push([u, JSON.parse(o.body)]); return Promise.resolve(); },
      document: { readyState: 'complete', getElementById: () => null, addEventListener() {} },
    };
    for (let i = 0; i < 2; i++) vm.runInNewContext(read('docs/assets/js/inspect-form.js'), ctx);
    return calls;
  };
  const v = visit('?utm_source=yard-sign&utm_medium=print&utm_campaign=' + A);
  ok('a coded visit reports the code once per session, and nothing else', v.length === 1 && v[0][0] === 'https://fn.test/yardSignScanned' && JSON.stringify(v[0][1]) === '{"code":"' + A + '"}', v);
  ok('every other visit, the shared yard sign code too, sends nothing', ['', '?utm_source=yard-sign&utm_medium=print&utm_campaign=storm-2026', '?utm_source=card&utm_campaign=' + A].every((q) => visit(q).length === 0));

  console.log('\nThe Yard Signs view');
  const draw = (codes) => {
    const el = { innerHTML: '', querySelectorAll: () => [] };
    const win = { NBDYardSignLogic: L, _leads: [], _user: { uid: 'u' }, _userClaims: {}, NBDSignCodes: codes };
    const doc = { getElementById: (id) => (id === 'signsScroll' ? el : null), querySelector: () => null, querySelectorAll: () => [], addEventListener() {} };
    vm.runInNewContext(read('docs/pro/js/yard-signs.js'), { window: win, document: doc, console, setTimeout, clearTimeout, navigator: {} });
    win.YardSigns._setData(signs.map((s) => Object.assign({ address: '1 Main St', dueAt: T }, s)));
    win.YardSigns.render();
    return el.innerHTML;
  };
  const off = draw(undefined);
  ok('off: no code, no scans, no QR button, even on a sign that has a code', !/QR code|scan|YSABC/i.test(off) && off.length > 500);
  ok('off by its own switch draws the same', draw({ on: () => false }) === off);
  const stub = { on: () => true, rowHtml: (s) => '[row ' + (s.code || 'shared') + ']', buttonHtml: (s) => (s.code ? '[qr]' : '') };
  const onHtml = draw(stub);
  ok('on: each sign shows its code line and the coded ones a QR button', (onHtml.match(/\[row /g) || []).length === 2 && (onHtml.match(/\[qr\]/g) || []).length === 1);
  const place = async (codes) => { // open the sheet, type an address, save; returns the doc written
    let click = null, doc0 = null;
    const inputs = { ysAddr: { value: '1 Main St' }, ysLead: { value: '' }, ysNote: { value: '' }, ysPhoto: { files: [] } };
    const win = { NBDYardSignLogic: L, _leads: [], _user: { uid: 'u' }, _userClaims: {}, NBDSignCodes: codes, db: {}, collection: () => 'c', serverTimestamp: () => 'TS', addDoc: async (c, d) => { doc0 = d; return { id: 'n' }; }, geocode: async () => ({ lat: 39.1, lon: -84.5 }) };
    let sheet = '';
    const doc = {
      getElementById: (id) => inputs[id] || null, querySelector: () => null, querySelectorAll: () => [], body: { appendChild: (n) => { sheet = n.innerHTML; } },
      createElement: () => ({ setAttribute() {}, style: {} }), addEventListener: (t, f) => { if (t === 'click') click = f; },
    };
    vm.runInNewContext(read('docs/pro/js/yard-signs.js'), { window: win, document: doc, console, setTimeout, clearTimeout, navigator: {} });
    const tap = (a) => { const b = { dataset: { ysAction: a } }; click({ target: { closest: () => b } }); };
    tap('open-place'); tap('save-place');
    await new Promise((r2) => setTimeout(r2, 20));
    return { doc: doc0, sheet };
  };
  const p0 = await place(undefined), p1 = await place(Object.assign({ fieldHtml: () => '[code pick]', picked: () => A }, stub)), p2 = await place(Object.assign({ fieldHtml: () => '', picked: () => '' }, stub));
  ok('off: the sheet has no code pick and the saved sign no code field', p0.doc && !('code' in p0.doc) && p0.doc.address === '1 Main St' && !/code/i.test(p0.sheet));
  ok('on: the picked code is saved with the sign; the shared code saves none', p1.doc.code === A && p1.sheet.includes('[code pick]') && !('code' in p2.doc));
  // The real module in a page: who gets codes, and what the rows say.
  const page = (flag, nbd) => {
    const win = { NBDFlags: { enabled: (n) => flag && n === 'yardSignCodes' }, _isNbdPlatformTenant: () => nbd, _user: { uid: 'u' }, NBDYardSignLogic: L, db: {}, doc: (...a) => a.slice(1).join('/'), getDoc: async (p) => ({ exists: () => p === 'companies/u/owner_numbers/yard_sign_scans', data: () => ({ bySign: { s2: 12 } }) }) };
    vm.runInNewContext(read('docs/pro/js/yard-sign-codes.js'), { window: win, document: { getElementById: (id) => (id === 'ysCode' ? { value: win.pick } : null) }, Uint8Array, console });
    win.NBDSignCodes.win = win;
    return win.NBDSignCodes;
  };
  ok('only with the flag on, and only for the company the public page belongs to', page(true, true).on() === true && page(false, true).on() === false && page(true, false).on() === false);
  const M = page(true, true);
  ok('before the counts load, a row shows the code alone', M.rowHtml(signs[1]).includes('Code ' + A + '<'));
  await M.load();
  ok('then its scans', M.rowHtml(signs[1]).includes('Code ' + A + ' · 12 scans<') && M.rowHtml(signs[0]).includes(' · 0 scans<') && M.rowHtml(signs[2]).includes('Shared code'));
  const field = M.fieldHtml([signs[0]], null);
  ok('placing a sign: a new code by default, the shared code and picked-up codes offered', /value="new" selected/.test(field) && /value="">The shared code/.test(field) && field.includes('value="' + A + '"'));
  let asked = 0;
  M.win.crypto = { getRandomValues: (u) => { asked++; return u.fill(9); } };
  M.win.pick = 'new'; const fresh = M.picked();
  M.win.pick = A; const kept = M.picked();
  ok('a new code comes from crypto.getRandomValues; a picked one is kept', asked === 1 && S.SIGN_CODE_RE.test(fresh) && kept === A);
  const df = (on) => { const got = []; const w = { ScriptLoader: { bundles: {}, loadBundle: (n) => got.push(n) }, NBDFlags: { enabled: (n) => on && n === 'yardSignCodes', isLoaded: () => true }, addEventListener() {} }; vm.runInNewContext(read('docs/pro/js/dark-features.js'), { window: w }); return got; };
  ok('its files are fetched only when the flag is on', df(false).length === 0 && JSON.stringify(df(true)) === '["signcodes"]');

  console.log('\nStorm alert: past customers');
  const ev = [{ lat: 39.1, lon: -84.5 }, { lat: 39.11, lon: -84.5 }];
  const past = (o) => Object.assign({ lat: 39.1, lng: -84.5, stage: 'closed', stageRole: 'won' }, o);
  const people = [past({ id: 'a' }), past({ id: 'b', lat: 39.6 }), past({ id: 'c', deleted: true }), past({ id: 'd', stage: 'new', stageRole: 'new' }), past({ id: 'e', lat: null }), past({ id: 'f', lat: 39.12 })];
  ok('counts each past customer in range once', SO.countPastCustomers(ev, people, 3) === 2, SO.countPastCustomers(ev, people, 3));
  const near = require(path.join(ROOT, 'functions/storm-watch.js'))._test;
  const wdb = (flag, broken) => ({ doc: () => ({ get: async () => ({ exists: true, data: () => ({ stormAlertExtras: flag }) }) }), collection: () => ({ where: () => ({ get: async () => { if (broken) throw new Error('down'); return { docs: people.map((x) => ({ id: x.id, data: () => x })) }; } }) }) });
  const counts = [await near.pastCustomersNear(wdb(true), ev), await near.pastCustomersNear(wdb(false), ev), await near.pastCustomersNear(wdb(true, true), ev)];
  ok('on: the count; off or unread: null', JSON.stringify(counts) === '[2,null,null]', counts);
  ok('the alert\'s words, and none at all when there is no count', near.pastCustomersText(2) === '2 past customers within 3 mi' && near.pastCustomersText(1) === '1 past customer within 3 mi' && near.pastCustomersText(null) === '');

  console.log('\nFEMA declaration on the storm record');
  const decl = (o) => Object.assign({ disasterNumber: 1, declarationTitle: 'SEVERE STORMS AND TORNADOES', declarationDate: '2026-05-20T00:00:00.000Z', incidentType: 'Severe Storm', incidentBeginDate: '2026-04-28T00:00:00.000Z', incidentEndDate: '2026-05-02T00:00:00.000Z' }, o);
  const fdb = () => { const kept = {}; return { kept, doc: (p) => ({ get: async () => ({ exists: !!kept[p], data: () => kept[p] }), set: async (d) => { kept[p] = d; } }) }; };
  const net = (list, seen) => async (u) => {
    (seen || []).push(u);
    if (/census/.test(u)) return { ok: true, json: async () => ({ result: { geographies: { Counties: [{ STATE: '39', COUNTY: '061', NAME: 'Hamilton County' }] } } }) };
    return { ok: true, json: async () => ({ DisasterDeclarationsSummaries: list }) };
  };
  const seen = [], d1 = fdb();
  const f1 = await Fema.femaForStorm(39.1, -84.5, '2026-04-30', { db: d1, now: T, fetchImpl: net([decl(), decl({ declarationTitle: 'PANDEMIC', incidentType: 'Biological', declarationDate: '2026-06-01' })], seen) });
  ok('declared: the owner\'s wording', f1.line === 'FEMA declared a disaster for this county: SEVERE STORMS AND TORNADOES, May 20, 2026' && f1.status === 'declared' && f1.readOn === '2026-12-01', f1);
  ok('only the point goes to Census and only the county to FEMA', seen.length === 2 && /^https:\/\/geocoding\.geo\.census\.gov\//.test(seen[0]) && /^https:\/\/www\.fema\.gov\/api\/open\/v2\/DisasterDeclarationsSummaries\?/.test(seen[1]) && /061/.test(seen[1]) && !/39\.1|84\.5/.test(seen[1]));
  await Fema.femaForStorm(39.1, -84.5, '2026-04-30', { db: d1, now: T + 3600000, fetchImpl: net([], seen) });
  ok('the county\'s list is kept a day', seen.length === 3);
  const f2 = await Fema.femaForStorm(39.1, -84.5, '2026-07-30', { db: fdb(), now: T, fetchImpl: net([decl()]) });
  ok('none for that day says so', f2.status === 'none' && f2.line === 'No FEMA disaster declaration found for this county for July 30, 2026', f2.line);
  const bad = [async () => { throw new Error('timeout'); }, async () => ({ ok: false, status: 503 }), async (u) => (/census/.test(u) ? net([])(u) : { ok: true, json: async () => ({ error: 'x' }) }), async () => ({ ok: true, json: async () => ({ result: { geographies: { Counties: [] } } }) })];
  let nc = true;
  for (const b of bad) { const x = await Fema.femaForStorm(39.1, -84.5, '2026-04-30', { db: fdb(), now: T, fetchImpl: b }); nc = nc && x.status === 'not_checked' && x.line === 'FEMA disaster declarations: not checked'; }
  ok('a timeout, an error, an odd answer or no county reads "not checked", never "none"', nc);
  ok('no wording about insurance, claims or this roof', !/insur|claim|roof|damage|pay/i.test([f1.line, f2.line, Fema.NOTICE].join(' ')));
  stubs['../shared'] = { callableRateLimit: async () => {}, assertNotViewer() {} };
  stubs['./_shared'] = { CORS_ORIGINS: [] };
  stubs['./geocode'] = {};
  stubs['../integrations/_shared'] = { secretValue: () => null };
  stubs['../integrations/hail'] = { lookupHail: async () => ({ provider: 'noaa', hits: [{ at: '2026-04-30T18:00:00Z', sizeInches: 1.25, lat: 39.1, lng: -84.5 }] }) };
  stubs['../integrations/asos-gust'] = { gustForAddressDay: async () => null };
  const Proof = require(path.join(ROOT, 'functions/handlers/storm-proof.js'));
  const prove = async (flag) => {
    let proof = null;
    const leadRef = { get: async () => ({ exists: true, data: () => ({ userId: 'u', companyId: 'u', lat: 39.1, lng: -84.5 }) }), set: async () => {}, collection: () => ({ add: async (d) => { proof = d; return { id: 'p' }; } }) };
    const cache = fdb();
    world = { collection: () => ({ doc: () => leadRef }), doc: (p) => (/^feature_flags/.test(p) ? { get: async () => ({ exists: true, data: () => ({ stormAlertExtras: flag }) }) } : cache.doc(p)) };
    const was = global.fetch; let calls = 0;
    global.fetch = (u) => { calls++; return net([decl()])(u); };
    try { return { out: await Proof.attachStormProof({ auth: { uid: 'u', token: {} }, data: { leadId: 'l' } }), proof, calls }; } finally { global.fetch = was; }
  };
  const on1 = await prove(true), off1 = await prove(false);
  ok('on: the record keeps it and the card gets the line', on1.proof.fema.status === 'declared' && on1.out.fema.line === f1.line && on1.proof.verified === true);
  ok('off: no request, nothing on the record, nothing in the answer', off1.calls === 0 && !('fema' in off1.proof) && !('fema' in off1.out) && off1.proof.verified === true);

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) process.exit(1);
})();

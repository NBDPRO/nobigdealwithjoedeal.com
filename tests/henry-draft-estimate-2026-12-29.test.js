#!/usr/bin/env node
/**
 * Draft estimates for Henry's key (J-110, Joe, 2026-12-29).
 *
 * One approved key may DRAFT a full roof replacement estimate from roof facts. The Estimate Builder's own files work
 * out the price on the server; the draft waits in the Agent inbox; only the owner can turn it into an estimate.
 *
 * The real MCP handler, the real callables, the real pricing engine and the real PDF link handler run over an
 * in-memory Firestore. Every rate and every customer here is made up.
 *
 *   A. the permission: off by default, one key, the owner's switch only, checked on every call
 *   B. an approved key makes a draft, changes it, previews it, looks a job up by ID
 *   C. one engine: the server's prices are the browser builder's prices, to the dollar, on the same roofs
 *   D. a price can never be given, set or changed; no saved rates = no price
 *   E. what it cannot do: send, delete, touch a real estimate, prices, settings; change a draft that was decided
 *   F. the PDF link: DRAFT on every page, nothing to sign, dies when it should
 *   G. every other key, and every company's own bots, are as they were
 *   H. the owner's screens: Agent inbox row, opening it in the builder, the switch on the key row
 *   I. wiring: deploy copy, deploy decision, template, rewrites
 *   J. Henry's first draft (2026-12-30): any insurance job on the customer stops it; the owner sees how the price was
 *      worked out; "50%" is never more than half
 *
 * Run: node tests/henry-draft-estimate-2026-12-29.test.js   (needs functions/node_modules)
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const Module = require('module');
const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label + (detail !== undefined ? ' — ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 400) : '')); failed++; }
}

// ── In-memory Firestore (the agent-tenant-bots-2026-10-04 idiom), with a log of every write ──
let WRITES = [];
function fakeDb() {
  const docs = new Map();
  let auto = 0;
  const setDotted = (o, k, v) => { const parts = k.split('.'); let cur = o; for (let i = 0; i < parts.length - 1; i++) { cur[parts[i]] = Object.assign({}, cur[parts[i]] || {}); cur = cur[parts[i]]; } cur[parts[parts.length - 1]] = v; };
  const snap = (p) => ({ id: p.split('/').pop(), ref: mk(p), exists: docs.has(p), data: () => docs.get(p) });
  const w = (p) => { WRITES.push(p); };
  function mk(p) {
    return {
      id: p.split('/').pop(), path: p,
      get: async () => { if (DOWN.some((d) => p.startsWith(d))) throw new Error('unavailable'); return snap(p); },
      set: async (v, o) => { w(p); docs.set(p, o && o.merge ? Object.assign({}, docs.get(p) || {}, v) : Object.assign({}, v)); },
      update: async (v) => { w(p); if (!docs.has(p)) throw new Error('NOT_FOUND ' + p); const cur = Object.assign({}, docs.get(p)); Object.keys(v).forEach((k) => setDotted(cur, k, v[k])); docs.set(p, cur); },
      collection: (n) => coll(p + '/' + n),
    };
  }
  const val = (x) => (x instanceof Date ? x.getTime() : x);
  const match = (d, f, op, v) => {
    if (!d || !Object.prototype.hasOwnProperty.call(d, f)) return false;
    const a = val(d[f]), b = val(v);
    return op === '==' ? a === b : op === '>=' ? a >= b : op === '<=' ? a <= b : op === '<' ? a < b : a > b;
  };
  function query(keys, filters, lim) {
    return {
      where: (f, op, v) => query(keys, filters.concat([[f, op, v]]), lim), orderBy: () => query(keys, filters, lim), limit: (n) => query(keys, filters, n),
      get: async () => { const rows = keys().filter((k) => filters.every(([f, op, v]) => match(docs.get(k), f, op, v))).slice(0, lim || 1e9).map(snap); return { docs: rows, size: rows.length, empty: !rows.length, forEach: (fn) => rows.forEach(fn) }; },
    };
  }
  function coll(cp) {
    const depth = cp.split('/').length + 1;
    const next = () => 'auto' + String(++auto).padStart(10, '0');
    const all = query(() => [...docs.keys()].filter((k) => k.startsWith(cp + '/') && k.split('/').length === depth), [], null);
    return Object.assign({}, all, {
      get: async () => { if (DOWN.some((d) => cp.startsWith(d))) throw new Error('unavailable'); return all.get(); },
      doc: (id) => mk(cp + '/' + (id || next())), add: async (v) => { const r = mk(cp + '/' + next()); await r.set(v); return r; },
    });
  }
  const group = (n) => query(() => [...docs.keys()].filter((k) => { const s = k.split('/'); return s.length % 2 === 0 && s[s.length - 2] === n; }), [], null);
  // jobsByLeadFromDocs walks ref.parent.parent.id.
  const withParents = (q) => Object.assign({}, q, { where: (...a) => withParents(q.where(...a)), limit: (n) => withParents(q.limit(n)), get: async () => { const r = await q.get(); r.docs.forEach((d) => { const s = d.ref.path.split('/'); d.ref.parent = { parent: { id: s[s.length - 3] } }; }); return r; } });
  return { docs, doc: mk, collection: coll, collectionGroup: (n) => withParents(group(n)), runTransaction: async (fn) => fn({ get: (r) => r.get(), set: (r, v, o) => r.set(v, o), update: (r, v) => r.update(v) }) };
}
let DOWN = [];
let DB = fakeDb();
const NBD = '1phDvAVXHSg82wDLegAbQFq14Ci1';
const people = {
  owner: { uid: NBD, token: { role: 'admin', companyId: NBD } },
  admin: { uid: 'adminN', token: { role: 'company_admin', companyId: NBD } },
  other: { uid: 'ownerA', token: { role: 'company_admin', companyId: 'coA' } },
};
const serverTimestamp = () => { const t = Date.now(); return { toMillis: () => t }; };
const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'firebase-admin/firestore') return { getFirestore: () => DB, FieldValue: { serverTimestamp } };
  if (request === 'firebase-admin/auth') return { getAuth: () => ({ getUser: async (uid) => { const p = Object.values(people).find((x) => x.uid === uid); return { uid, disabled: false, customClaims: p ? p.token : {} }; } }) };
  if (/upstash-ratelimit$/.test(request)) return { enforceRateLimit: async () => ({ count: 1 }) };
  return origLoad.apply(this, arguments);
};
const L = require(path.join(ROOT, 'functions', 'agent-mcp-logic.js'));
const M = require(path.join(ROOT, 'functions', 'agent-mcp.js'));
const E = require(path.join(ROOT, 'functions', 'estimate-draft-logic.js'));
const Engine = require(path.join(ROOT, 'functions', 'estimate-engine.js'));
const Pdf = require(path.join(ROOT, 'functions', 'estimate-draft-pdf.js'))._internal;

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const HENRY = 'nbdk_' + 'henry_key_0000000000000000000', HENRY2 = 'nbdk_' + 'henry_old_0000000000000000000';
const LINCOLN = 'nbdk_' + 'quinn_key_0000000000000000000', BOT_A = 'nbdk_' + 'compA_key_0000000000000000000';
const RATES = { economy: 201, good: 302, better: 403, best: 504, beyond: 605 };   // made up
const PROFILE = { pricing: { tierRates: RATES } };
const S = (p, v) => DB.docs.set(p, v);
const at = (p) => DB.docs.get(p);
function seed() {
  DB = fakeDb(); WRITES = []; DOWN = [];
  S('companyProfile/' + NBD, JSON.parse(JSON.stringify(PROFILE)));
  S('agent_keys/' + sha(HENRY), { botId: 'marcus', companyId: NBD, active: true, prefix: 'nbdk_henr', createdBy: NBD, grants: ['estimate_draft'] });
  S('agent_keys/' + sha(HENRY2), { botId: 'marcus', companyId: NBD, active: true, prefix: 'nbdk_old', createdBy: NBD });
  S('agent_keys/' + sha(LINCOLN), { botId: 'quinn', companyId: NBD, active: true, prefix: 'nbdk_quin', createdBy: NBD, grants: ['estimate_draft'] });
  S('leads/lead1', { companyId: NBD, userId: NBD, customerId: 'NBD-9001', firstName: 'Pat', lastName: 'Sample', address: '100 Example St, Dayton, OH 45402', phone: '5135550142', email: 'pat@example.test', stage: 'contacted', jobType: 'cash' });
  S('leads/lead2', { companyId: NBD, userId: NBD, firstName: 'Ira', lastName: 'Claim', address: '2 Example St, Dayton, OH', stage: 'new', insCarrier: 'Sample Mutual', claimNumber: 'C-1' });
  S('leads/lead3', { companyId: NBD, userId: NBD, firstName: 'Lee', lastName: 'Gone', address: '3 Example St, Dayton, OH', stage: 'lost' });
  S('leads/lead1/jobs/job77', { companyId: NBD, userId: NBD, title: 'Roof', stage: 'contacted', jobValue: 0 });
  S('estimates/est500', { companyId: NBD, userId: NBD, leadId: 'lead1', number: 'NBD-V2-500', grandTotal: 1234, status: 'draft', createdAt: Date.now() });
  S('invoices/inv9', { companyId: NBD, createdBy: NBD, leadId: 'lead1', invoiceNumber: 'NBD-2026-0101-SAMP' });
  S('companies/coA', { ownerId: 'ownerA', name: 'Sample Roofing Co.' });
  S('subscriptions/coA', { status: 'active', plan: 'team' });
  S('companyProfile/coA', { brand: { legalName: 'Sample Roofing Co.' }, pricing: { tierRates: RATES } });
  S('agent_bots/aaaaaaaa1111', { companyId: 'coA', active: true, name: 'Helper', tools: ['list_leads', 'draft_estimate', 'find_job'], createdBy: 'ownerA' });
  S('agent_keys/' + sha(BOT_A), { botId: 'c_aaaaaaaa1111', customBotId: 'aaaaaaaa1111', companyId: 'coA', active: true, createdBy: 'ownerA', grants: ['estimate_draft'] });
  S('leads/leadA', { companyId: 'coA', userId: 'ownerA', firstName: 'Avery', lastName: 'Able', stage: 'new', customerId: 'SR-1' });
}
async function http(key, body) {
  const req = { method: 'POST', headers: { authorization: 'Bearer ' + key }, body, get(h) { return this.headers[String(h).toLowerCase()]; } };
  const res = { code: 200, body: null, set() { return this; }, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; }, end() { return this; } };
  await M._internal.handleHttp(req, res);
  return res;
}
const rpc = (method, params) => ({ jsonrpc: '2.0', id: 1, method, params: params || {} });
async function tool(key, name, args) {
  const r = await http(key, rpc('tools/call', { name, arguments: args || {} }));
  const res = r.body && r.body.result;
  if (!res) return { http: r.code, text: JSON.stringify(r.body), isError: true };
  let json = null; try { json = JSON.parse(res.content[0].text); } catch (_) { json = null; }
  return { isError: res.isError === true, text: res.content[0].text, json };
}
const names = async (key) => ((await http(key, rpc('tools/list'))).body.result.tools || []).map((t) => t.name);
const cb = async (fn, who, data) => { try { return { r: await M._internal[fn]({ auth: people[who], data }) }; } catch (e) { return { err: e.message }; } };
const ROOF = { roof_sqft: 2400, pitch: 6, stories: 1 };
const make = (extra, roof) => tool(HENRY, 'draft_estimate', Object.assign({ work: 'full_roof_replacement', lead_id: 'lead1', roof: roof || ROOF }, extra));
const drafts = () => [...DB.docs.keys()].filter((k) => /^agent_inbox\/[^/]+$/.test(k));
const nets = ['find_job', 'draft_estimate', 'draft_estimate_pdf'];

// The browser's builder with the same company prices, worked by the taps a person makes. Not the server's window,
// and not the shared driver: an independent second opinion on every total.
const world = require('./lib/estimate-world.js');
function browserPrices(o) {
  const W = world(true), byId = {};
  W.document.getElementById = (id) => (byId[id] = byId[id] || Object.assign(W.document.createElement('div'), { id, children: [], options: [], removeAttribute() {}, replaceChildren() {}, insertBefore: (n) => n, insertAdjacentHTML() {}, after() {}, contains: () => true }));
  W._user = { uid: NBD }; W._leads = [{ id: 'lead1', firstName: 'Pat', lastName: 'Sample', address: '100 Example St, Dayton, OH 45402' }];
  W._companyProfile = JSON.parse(JSON.stringify(o.profile || PROFILE));
  if (o.settings) W.localStorage.setItem('nbd_est_settings_v3', JSON.stringify(o.settings));
  const U = W.EstimateV2UI;
  U.open({ leadId: 'lead1' });
  U.setJobMode('cash');
  Object.keys(o.m).forEach((k) => U.updateMeasurement(k, o.m[k]));
  U.getState().county = o.county || '';
  U._test.setTierChoice(o.tier || 'better');
  U.loadPreset('standard-reroof');
  U.setMode('per-sq');
  if (o.brand) U.setRoofBrand(o.brand);
  const e = U._test.effectiveEstimate();
  return { total: e.total, prices: [e.prices.economy, e.prices.good, e.prices.better, e.prices.best, e.prices.beyond].join() };
}

(async () => {
  console.log('A. the permission');
  seed();
  ok('the three tools are on the approved key', (await names(HENRY)).filter((n) => nets.indexOf(n) !== -1).join() === nets.join());
  ok('another key of the SAME bot, not switched on, does not see them', !(await names(HENRY2)).some((n) => nets.indexOf(n) !== -1));
  for (const n of nets) {
    const r = await tool(HENRY2, n, { id: 'lead1', draft_id: 'x', work: 'full_roof_replacement', lead_id: 'lead1', roof: ROOF });
    ok('…and is refused if it asks for ' + n + ' by name', r.isError && /not part of your role/.test(r.text), r.text);
  }
  ok('a grant written on another house bot\'s key does nothing (Lincoln)', !(await names(LINCOLN)).some((n) => nets.indexOf(n) !== -1) && (await tool(LINCOLN, 'draft_estimate', {})).isError);
  ok('a grant and tool names written on a company\'s own bot do nothing', !(await names(BOT_A)).some((n) => nets.indexOf(n) !== -1) && (await tool(BOT_A, 'find_job', { id: 'leadA' })).isError);
  ok('nothing was filed by any of that', drafts().length === 0);
  const kid = sha(HENRY2);
  const flip = (who, on, id) => cb('saveSettings', who, { keyGrant: { id: id || kid, grant: 'estimate_draft', on } });
  ok('an admin who is not the owner cannot switch it on', /Only the company owner/.test((await flip('admin', true)).err || ''));
  ok('another company cannot switch it on', !!(await flip('other', true)).err && !(at('agent_keys/' + kid).grants || []).length);
  ok('it cannot be switched on for another bot\'s key', /cannot have this permission/.test((await flip('owner', true, sha(LINCOLN))).err || ''));
  ok('no other permission exists', !!(await cb('saveSettings', 'owner', { keyGrant: { id: kid, grant: 'send_email', on: true } })).err);
  const on = await flip('owner', true);
  ok('the owner switches it on: that key gets the tools on its next call', on.r && on.r.on === true && (await names(HENRY2)).indexOf('draft_estimate') !== -1, on);
  await flip('owner', false);
  ok('the owner switches it off: gone on the next call', (await names(HENRY2)).indexOf('draft_estimate') === -1 && (await tool(HENRY2, 'draft_estimate', { work: 'full_roof_replacement', lead_id: 'lead1', roof: ROOF })).isError);
  const mint = await cb('createKey', 'owner', { botId: 'marcus', platform: 'grok' });
  const minted = [...DB.docs.keys()].filter((k) => k.startsWith('agent_keys/') && ![HENRY, HENRY2, LINCOLN, BOT_A].map(sha).some((h) => k.endsWith(h)))[0];
  ok('a new key for the same bot starts without it', !!minted && !(at(minted).grants || []).length, mint);
  const list = (await cb('listKeys', 'owner', {})).r;
  ok('the Bots & API page can show the switch on Henry\'s keys only', list.keys.filter((k) => typeof k.draftEstimates === 'boolean').every((k) => k.botId === 'marcus') && list.keys.filter((k) => k.draftEstimates === true).length === 1);
  ok('…and no company is offered these tools for its own bots', !list.toolCatalog.some((t) => nets.indexOf(t.name) !== -1) && !!L.normalizeBotInput({ name: 'x', tools: ['draft_estimate'] }).error);
  S('agent_keys/' + sha(HENRY), Object.assign({}, at('agent_keys/' + sha(HENRY)), { active: false }));
  ok('a revoked key gets nothing', (await http(HENRY, rpc('tools/list'))).code === 401);

  console.log('B. make, change, look up');
  seed();
  const a = await make({ measured_by: 'roof report', note: 'Check the back slope' });
  const id = a.json && a.json.draft_id;
  const it = id && at('agent_inbox/' + id);
  ok('a draft is made on an existing lead', !a.isError && !!it && it.leadId === 'lead1' && it.kind === 'estimate_draft' && !/^draft_/.test(it.kind) && it.status === 'pending' && it.companyId === NBD, a.text);
  ok('it is labeled DRAFT everywhere: the answer, the item, its title and its text', a.json.label === 'DRAFT' && /^DRAFT/.test(a.json.status) && it.estimate.label === 'DRAFT' && it.estimate.state === 'draft' && /^DRAFT/.test(it.title) && /^DRAFT estimate, not approved/.test(it.text));
  ok('all five packages are priced, by the company\'s own names', a.json.packages.map((p) => p.name).join() === 'Economy,Standard,Preferred,Elite,Beyond' && a.json.packages.every((p) => p.total > 0));
  ok('what was not given is said, so the owner sees the assumptions', a.json.not_given.some((x) => /Pipe boots/.test(x)) && a.json.not_given.some((x) => /County/.test(x)));
  ok('no phone or email in the answer or the item', !/5135550142|pat@example/.test(a.text + JSON.stringify(it)));
  ok('no cost, margin or profit anywhere in it', !/cost|margin|profit|markup/i.test(JSON.stringify(it.estimate) + a.text), (JSON.stringify(it.estimate) + a.text).match(/.{20}(cost|margin|profit|markup).{20}/i));
  ok('Lincoln\'s check starts as not done', it.quinn.state === 'unchecked' && it.verified === false);
  const b = await tool(HENRY, 'draft_estimate', { work: 'full_roof_replacement', draft_id: id, roof: { roof_sqft: 3000, package: 'elite' } });
  const it2 = at('agent_inbox/' + id);
  ok('it can be changed while it waits: same draft, only the given facts move, priced again', !b.isError && b.json.draft_id === id && b.json.revision === 2 && it2.estimate.inputs.roof_sqft === 3000 && it2.estimate.inputs.pitch === 6 && b.json.package_picked === 'elite' && b.json.total !== a.json.total, b.text);
  ok('…still a DRAFT, still waiting, the note kept, the check reset', it2.status === 'pending' && it2.estimate.label === 'DRAFT' && it2.reason === 'Check the back slope' && it2.quinn.state === 'unchecked');
  ok('a second draft for the same customer is refused and points at the first', (await make()).isError && drafts().length === 1);
  for (const [what, q, m] of [['lead_id', 'lead1', 'lead_id'], ['customer ID, any case', 'nbd-9001', 'customer ID'], ['job ID', 'job77', 'job ID'], ['estimate number', 'NBD-V2-500', 'estimate'], ['invoice number', 'NBD-2026-0101-SAMP', 'invoice'], ['draft_id', id, 'draft estimate']]) {
    const r = await tool(HENRY, 'find_job', { id: q });
    ok('found by ' + what, !r.isError && r.json.matched_on === m && r.json.customer.lead_id === 'lead1' && r.json.jobs[0].job_id === 'job77' && r.json.drafts_waiting[0].draft_id === id, r.text);
    ok('…with no phone or email', !/5135550142|pat@example/.test(r.text));
  }
  for (const q of ['NBD-2026-0923-ZZZZ', 'lead99', 'NBD-900', 'leadA', 'SR-1']) {
    const r = await tool(HENRY, 'find_job', { id: q });
    ok('an ID nothing here carries is a clear not-found, never a near match: ' + q, r.isError && /^Not found: nothing in NBD Pro carries the ID/.test(r.text) && r.text.indexOf(q) !== -1, r.text);
  }
  S('leads/lead3/jobs/job77', { companyId: NBD, userId: NBD });
  ok('an ID two customers share is not guessed', /matches 2 customers/.test((await tool(HENRY, 'find_job', { id: 'job77' })).text));

  console.log('C. one engine, one price');
  const roofs = [
    ['plain ranch', { roof_sqft: 2400, pitch: 6, stories: 1 }, { rawSqft: 2400, pitch: 6, stories: 1 }],
    ['steep two story', { roof_sqft: 3150, pitch: 9, stories: 2, pipes: 5 }, { rawSqft: 3150, pitch: 9, stories: 2, pipes: 5 }],
    ['cut up, three layers, hard access', { roof_sqft: 4020, pitch: 12, stories: 3, layers: 3, cut_up_roof: true, access: 'difficult' }, { rawSqft: 4020, pitch: 12, stories: 3, tearOffLayers: 3, cutUpRoof: true, accessLevel: 'difficult' }],
    ['chimney and skylight, a county', { roof_sqft: 1875, pitch: 7, stories: 1, chimney_flashing: true, large_chimney: true, skylight_flashing: true, county: 'butler-oh' }, { rawSqft: 1875, pitch: 7, stories: 1, hasChimneyFlash: true, chimneyLarge: true, hasSkylightFlash: true }, 'butler-oh'],
    ['small, Kentucky', { roof_sqft: 900, pitch: 4, stories: 1, county: 'kenton-ky' }, { rawSqft: 900, pitch: 4, stories: 1 }, 'kenton-ky'],
    ['all lengths, Elite TAMKO', { roof_sqft: 2766, pitch: 8, stories: 2, ridge_lf: 60, hip_lf: 40, valley_lf: 32, eave_lf: 180, rake_lf: 90, package: 'elite', shingle_brand: 'tamko' }, { rawSqft: 2766, pitch: 8, stories: 2, ridgeLf: 60, hipLf: 40, valleyLf: 32, eaveLf: 180, rakeLf: 90 }, '', 'best', 'tamko'],
    ['very steep', { roof_sqft: 2200, pitch: 16, stories: 2, package: 'beyond' }, { rawSqft: 2200, pitch: 16, stories: 2 }, '', 'beyond'],
  ];
  const profiles = [['saved rates only', PROFILE, null],
    ['saved add-ons, minimums and a tax of its own', { pricing: { tierRates: { economy: 111.5, good: 222.25, better: 333, best: 444, beyond: 555 }, addonPrices: { steepPerSq: 11, twoStoryPerSq: 7, matDelivery: 33 }, dumpFee: 77, tearOffExtraPerSq: 13, minHouseSq: 12, smallRoofMinimum: { underSq: 15, amount: 4321 }, fallbackTaxRate: 0.05 } }, null],
    ['the owner\'s own device settings', PROFILE, { roundTo: 100, minJobCharge: 9000 }]];
  const base = { companyId: NBD, ownerUid: NBD, lead: { id: 'lead1', firstName: 'Pat', lastName: 'Sample', address: '100 Example St, Dayton, OH 45402' } };
  for (const [pname, profile, settings] of profiles) {
    for (const [name, inputs, m, county, tier, brand] of roofs) {
      const srv = await Engine.priceDraft(Object.assign({}, base, { profile, settings, inputs }));
      const web = browserPrices({ profile, settings, m, county, tier, brand });
      const five = srv.packages && srv.packages.map((p) => p.total).join();
      ok(pname + ', ' + name + ': server = browser, all five packages and the total', !srv.error && srv.total === web.total && five === web.prices, { srv: srv.error || [srv.total, five], web });
    }
  }
  const one = await Engine.priceDraft(Object.assign({}, base, { profile: PROFILE, inputs: ROOF }));
  const dbl = await Engine.priceDraft(Object.assign({}, base, { profile: { pricing: { tierRates: Object.fromEntries(Object.keys(RATES).map((k) => [k, RATES[k] + 100])) } }, inputs: ROOF }));
  ok('the prices follow Company Prices: raise every rate and every package goes up', one.packages.every((p, i) => dbl.packages[i].total > p.total));
  ok('the quote the PDF prints carries the same total and the same five prices', one.payload.total === one.total && one.payload.tierList.map((t) => t.total).join() === one.packages.map((p) => p.total).join());

  console.log('D. a price can never be given');
  seed();
  for (const [what, roof] of [['tier_rates', { tier_rates: { good: 1 } }], ['price_per_sq', { price_per_sq: 1 }], ['total', { total: 5000 }], ['discount', { discount: 500 }], ['tax_rate', { tax_rate: 0 }], ['rateAddPerSq', { rateAddPerSq: { better: 5 } }], ['minJobCharge', { minJobCharge: 0 }], ['deposit', { deposit: 0 }]]) {
    const r = await make({}, Object.assign({}, ROOF, roof));
    ok('roof.' + what + ' is refused, in words', r.isError && /A bot never sets or changes a price/.test(r.text), r.text);
  }
  ok('a price beside the roof is refused too', /never sets or changes a price/.test((await make({ price: 9999 })).text) && /never sets or changes a price/.test((await make({ grand_total: 1 })).text));
  ok('an unknown roof fact is refused, not ignored', /Not a roof fact/.test((await make({}, Object.assign({ gutters_lf: 100 }, ROOF))).text) && /Not a roof fact/.test((await make({}, Object.assign({ __proto: 1 }, ROOF))).text));
  for (const [what, roof] of [['no size', { pitch: 6, stories: 1 }], ['a size as text', { roof_sqft: '2400', pitch: 6, stories: 1 }], ['a negative size', { roof_sqft: -5, pitch: 6, stories: 1 }], ['a fraction of a story', { roof_sqft: 2400, pitch: 6, stories: 1.5 }], ['a pitch of 0', { roof_sqft: 2400, pitch: 0, stories: 1 }], ['roof as a list', [1]], ['an unknown county', Object.assign({ county: 'nowhere-xx' }, ROOF)], ['an unknown package', Object.assign({ package: 'platinum' }, ROOF)]]) {
    ok('refused: ' + what, (await make({}, roof)).isError);
  }
  const noRates = async (p) => { S('companyProfile/' + NBD, p); return make(); };
  for (const [what, p] of [['no saved prices', {}], ['one package has no rate', { pricing: { tierRates: { economy: 1, good: 2, better: 3, best: 4 } } }], ['a rate of 0', { pricing: { tierRates: Object.assign({}, RATES, { good: 0 }) } }]]) {
    const r = await noRates(p);
    ok('stops, with no starter price, when: ' + what, r.isError && /Stopped: the company's saved roof prices could not be read/.test(r.text), r.text);
  }
  seed(); DOWN = ['companyProfile/'];
  ok('stops when the prices cannot be read', /Stopped/.test((await make()).text) || (await make()).isError);
  seed(); DOWN = ['userSettings/'];
  ok('stops when the owner\'s device settings cannot be read (the browser total could differ)', /Stopped/.test((await make()).text));
  DOWN = [];
  ok('not one of those left a draft behind', drafts().length === 0);

  console.log('E. what it cannot do');
  seed();
  const before = JSON.stringify([...DB.docs].filter(([k]) => !/^agent_/.test(k)));
  const c1 = await make(); const cid = c1.json.draft_id;
  await tool(HENRY, 'draft_estimate', { work: 'full_roof_replacement', draft_id: cid, roof: { pipes: 3 } });
  await tool(HENRY, 'draft_estimate_pdf', { draft_id: cid }); await tool(HENRY, 'find_job', { id: 'lead1' });
  await new Promise((r) => setTimeout(r, 5));
  ok('make + change + PDF + look up wrote only the inbox item, its lock, the key\'s own counters, the bell and the audit row',
    WRITES.every((p) => /^(agent_inbox|agent_inbox_keys|agent_keys|agent_audit|notifications)\//.test(p)), WRITES.filter((p) => !/^(agent_|notifications)/.test(p)));
  ok('customers, estimates, invoices, prices and settings are exactly as they were', JSON.stringify([...DB.docs].filter(([k]) => !/^(agent_|notifications)/.test(k))) === before);
  const all = await names(HENRY);
  ok('no tool of this key sends, deletes, signs, approves or edits a price', !all.some((n) => /send|delete|remove|sign|accept|approve|finalize|price|rate|setting/i.test(n)), all);
  for (const bad of ['send_estimate', 'delete_estimate', 'finalize_estimate', 'sign_estimate', 'accept_estimate', 'update_prices', 'save_settings']) ok('asking for ' + bad + ' is refused', (await tool(HENRY, bad, { draft_id: cid })).isError);
  ok('it cannot mark a draft final, signed or accepted', (await make({ draft_id: cid, status: 'accepted' })).isError && (await make({ draft_id: cid, state: 'final' })).isError && at('agent_inbox/' + cid).status === 'pending');
  const real = await tool(HENRY, 'draft_estimate', { work: 'full_roof_replacement', draft_id: 'est500', roof: ROOF });
  ok('a saved estimate cannot be changed through it', real.isError && /saved estimate, not a draft/.test(real.text), real.text);
  ok('a draft cannot be moved to another customer', (await tool(HENRY, 'draft_estimate', { work: 'full_roof_replacement', draft_id: cid, lead_id: 'lead3', roof: {} })).isError);
  for (const st of ['approved', 'dismissed', 'withdrawn', 'sent_by_owner']) {
    const keep = at('agent_inbox/' + cid); S('agent_inbox/' + cid, Object.assign({}, keep, { status: st }));
    const u = await tool(HENRY, 'draft_estimate', { work: 'full_roof_replacement', draft_id: cid, roof: { roof_sqft: 9999 } });
    const p = await tool(HENRY, 'draft_estimate_pdf', { draft_id: cid });
    ok('once it is ' + st + ' it is no longer a draft: no change, no preview', u.isError && /no longer a draft/.test(u.text) && p.isError && at('agent_inbox/' + cid).estimate.inputs.roof_sqft === 2400, u.text);
    S('agent_inbox/' + cid, keep);
  }
  S('agent_inbox/theirs', Object.assign({}, at('agent_inbox/' + cid), { botId: 'tucker' })); S('agent_inbox/coAs', Object.assign({}, at('agent_inbox/' + cid), { companyId: 'coA' })); S('agent_inbox/note1', { companyId: NBD, botId: 'marcus', kind: 'file_note', status: 'pending' });
  for (const x of ['theirs', 'coAs', 'note1', 'nothing']) ok('not its own draft (' + x + '): unknown draft_id', /unknown draft_id/.test((await tool(HENRY, 'draft_estimate', { work: 'full_roof_replacement', draft_id: x, roof: ROOF })).text));
  ok('no draft on a customer who is not there', /unknown lead_id/.test((await make({ lead_id: 'lead99' })).text) && /unknown lead_id/.test((await make({ lead_id: 'leadA' })).text));
  ok('no draft on an insurance job', /insurance job/.test((await make({ lead_id: 'lead2' })).text));
  ok('no draft on a lost lead', /marked lost/.test((await make({ lead_id: 'lead3' })).text));
  ok('full roof replacements only', /full roof replacements only/.test((await make({ work: 'repair' })).text) && /full roof replacements only/.test((await make({ work: undefined })).text));
  S('agent_settings/' + NBD, { enabled: false });
  ok('the company\'s bot switch still stops it', (await http(HENRY, rpc('tools/list'))).code === 403);

  console.log('F. the PDF link');
  seed();
  const d1 = await make(); const did = d1.json.draft_id;
  const pdf = await tool(HENRY, 'draft_estimate_pdf', { draft_id: did });
  const m = /\?d=([^&]+)&t=([A-Za-z0-9_-]{43})$/.exec((pdf.json || {}).pdf_url || '');
  ok('a private link comes back, on our own site, marked DRAFT', !pdf.isError && !!m && m[1] === did && /^https:\/\/nobigdealwithjoedeal\.com\/api\/draft-estimate-pdf\?/.test(pdf.json.pdf_url) && pdf.json.label === 'DRAFT', pdf.text);
  ok('only the token\'s hash is stored', JSON.stringify(at('agent_inbox/' + did)).indexOf(m[2]) === -1 && at('agent_inbox/' + did).preview.hash === sha(m[2]));
  let rendered = null;
  const deps = (o) => Object.assign({ db: () => DB, enforceRateLimit: async () => ({ allowed: true }), pdfLib: {},
    render: { buildDocHtml: async (t, p, co) => { rendered = { t, p, co }; return { html: 'h' }; }, htmlToPdf: async () => { throw new Error('stop here'); } } }, o);
  const open = async (q, o, method) => { const r = { code: 200, h: {}, set(k, v) { this.h[k] = v; return this; }, status(c) { this.code = c; return this; }, type(t) { this.t = t; return this; }, send(x) { this.body = x; return this; }, end() { return this; } }; rendered = null; await Pdf.handle({ method: method || 'GET', query: q }, r, deps(o)); return r; };
  const good = { d: did, t: m[2] };
  const r1 = await open(good);
  ok('it renders the estimate template with this draft', rendered && rendered.t === 'estimate' && rendered.co === NBD && rendered.p.draft === true && rendered.p.total === d1.json.total);
  ok('the paper says DRAFT where the estimate number goes, and "not approved"', rendered.p.projectMeta.some((x) => x.label === 'Estimate No.' && /^DRAFT-/.test(x.value)) && rendered.p.projectMeta.some((x) => /not approved/.test(x.value)));
  ok('no phone or email of the customer on it', !/5135550142|pat@example/.test(JSON.stringify(rendered.p)));
  ok('never cached, never indexed, no referrer', /no-store/.test(r1.h['Cache-Control']) && /noindex/.test(r1.h['X-Robots-Tag']) && r1.h['Referrer-Policy'] === 'no-referrer');
  const refused = async (label, q, prep, method) => {
    const keep = new Map(DB.docs); if (prep) prep();
    const r = await open(q, null, method); DB.docs.clear(); keep.forEach((v, k) => DB.docs.set(k, v));
    ok('link refused: ' + label, rendered === null && (r.code === 404 || r.code === 405), r.code);
  };
  const patch = (p, v) => S(p, Object.assign({}, at(p), v)), item = 'agent_inbox/' + did, kdoc = 'agent_keys/' + sha(HENRY);
  await refused('a wrong token', { d: did, t: 'A'.repeat(43) });
  await refused('no token', { d: did });
  await refused('another draft\'s id', { d: 'nothing', t: m[2] });
  await refused('a path in the id', { d: '../leads/lead1', t: m[2] });
  await refused('after 30 minutes', good, () => patch(item, { preview: Object.assign({}, at(item).preview, { expiresAt: Date.now() - 1 }) }));
  await refused('after 20 opens', good, () => patch(item, { preview: Object.assign({}, at(item).preview, { opens: 20 }) }));
  await refused('once the owner decided it', good, () => patch(item, { status: 'approved' }));
  await refused('once it is withdrawn', good, () => patch(item, { status: 'withdrawn' }));
  await refused('once the key is revoked', good, () => patch(kdoc, { active: false }));
  await refused('once the key loses the permission', good, () => patch(kdoc, { grants: [] }));
  await refused('while the company\'s bots are off', good, () => S('agent_settings/' + NBD, { enabled: false }));
  await refused('while this bot is paused', good, () => S('agent_settings/' + NBD, { pausedBots: ['marcus'] }));
  await refused('a POST', good, null, 'POST');
  await tool(HENRY, 'draft_estimate', { work: 'full_roof_replacement', draft_id: did, roof: { pipes: 9 } });
  await refused('once the draft is changed', good);
  S('companyProfile/' + NBD, { pricing: { tierRates: Object.assign({}, RATES, { better: 999 }) } });
  const stale = await tool(HENRY, 'draft_estimate_pdf', { draft_id: did });
  ok('prices changed since the draft: no PDF until it is priced again', stale.isError && /prices changed since this draft/.test(stale.text), stale.text);
  ok('…and an empty change prices it again', !(await tool(HENRY, 'draft_estimate', { work: 'full_roof_replacement', draft_id: did, roof: {} })).isError && !(await tool(HENRY, 'draft_estimate_pdf', { draft_id: did })).isError);
  let lib = null; for (const n of [path.join(ROOT, 'functions', 'node_modules', 'pdf-lib'), 'pdf-lib', process.env.PDF_LIB_FOR_TEST]) { try { if (n && !lib) lib = origLoad(n, module, false); } catch (_) { /* next */ } }
  if (!lib) console.log('  - SKIP the stamp on real pages: pdf-lib is not installed here');
  else {
    const doc = await lib.PDFDocument.create(); for (let i = 0; i < 3; i++) doc.addPage([612, 792]).drawText('page ' + (i + 1), { x: 50, y: 700, size: 12 });
    const out = await lib.PDFDocument.load(await Pdf.stampDraft(await doc.save(), lib));
    const zlib = require('zlib');
    const text = (pg) => { const c = pg.node.Contents(); const arr = c.asArray ? c.asArray() : [c]; return arr.map((r) => { const s = pg.doc.context.lookup(r); let b = Buffer.from(s.getContents()); try { b = zlib.inflateSync(b); } catch (_) { /* plain */ } return b.toString('latin1'); }).join('\n'); };
    const hex = (s) => Buffer.from(s, 'latin1').toString('hex').toUpperCase();
    ok('DRAFT is stamped on every page of a real PDF', out.getPageCount() === 3 && out.getPages().every((pg) => { const t = text(pg).toUpperCase(); return t.indexOf(hex('DRAFT')) !== -1 && t.indexOf(hex(Pdf.STAMP)) !== -1; }));
  }

  console.log('G. everyone else is as they were');
  seed();
  const base17 = ['crm_summary', 'schedule', 'overdue_followups', 'list_leads', 'lead_detail', 'estimates_status', 'closes_this_week', 'storm_near_customers', 'match_photo_location', 'rules_reference', 'review_sprint', 'file_note', 'file_reminder', 'file_report', 'draft_text', 'draft_email', 'withdraw_item'];
  ok('Henry\'s other key has exactly the 17 tools it had', (await names(HENRY2)).join() === base17.join(), await names(HENRY2));
  ok('the approved key keeps those 17 and gains three', (await names(HENRY)).join() === base17.concat(nets).join());
  ok('no house bot\'s own list holds them', !Object.values(L.BOTS).some((x) => x.tools.some((t) => nets.indexOf(t) !== -1)));
  ok('a company\'s bot keeps the tool it was given and still works', (await names(BOT_A)).join() === 'list_leads' && !(await tool(BOT_A, 'list_leads', {})).isError);
  ok('Henry\'s other key still reads and files', !(await tool(HENRY2, 'lead_detail', { lead_id: 'lead1' })).isError && !(await tool(HENRY2, 'file_note', { lead_id: 'lead1', text: 'Left a door hanger' })).isError);
  const g = await make();
  ok('Henry can take his own draft back; it is kept, marked withdrawn', !(await tool(HENRY, 'withdraw_item', { item_id: g.json.draft_id, reason: 'Wrong roof' })).isError && at('agent_inbox/' + g.json.draft_id).status === 'withdrawn');
  const g2 = await make();
  ok('Lincoln can check a draft; Henry cannot check his own', !g2.isError && !(await tool(LINCOLN, 'verify_item', { item_id: g2.json.draft_id, ok: true })).isError && at('agent_inbox/' + g2.json.draft_id).quinn.state === 'passed');
  await tool(HENRY, 'draft_estimate', { work: 'full_roof_replacement', draft_id: g2.json.draft_id, roof: { pipes: 2 } });
  ok('…and a change after the check takes the check off', at('agent_inbox/' + g2.json.draft_id).quinn.state === 'unchecked' && at('agent_inbox/' + g2.json.draft_id).verified === false);

  console.log('H. the owner\'s screens');
  const inbox = (() => {
    const w = { addEventListener() {}, location: { search: '' }, _leads: [{ id: 'lead1', firstName: 'Pat', lastName: 'Sample' }], _userClaims: {}, _user: { uid: NBD } };
    w.window = w;
    w.document = { readyState: 'complete', body: {}, addEventListener() {}, getElementById: () => null, createElement: () => ({}) };
    const cx = vm.createContext({ window: w, document: w.document, navigator: { userAgent: 'x' }, setTimeout: () => 0, console, MutationObserver: class { observe() {} } });
    vm.runInContext(read('docs/pro/js/agent-inbox.js'), cx);
    vm.runInContext(read('docs/pro/js/estimate-agent-ui.js'), cx);
    return Object.assign({ w, ui: w.NBDEstimateAgentUI, plainRow: w.NBDAgentInbox.rowHtml }, w.NBDAgentInbox);
  })();
  const evil = JSON.parse(JSON.stringify(Object.assign({}, at('agent_inbox/' + g2.json.draft_id), { createdAt: null, decidedAt: null, updatedAt: null, id: 'd1', reason: '<img src=x onerror=alert(1)>', bot: '<b>x</b>' })));
  const plain = inbox.plainRow(evil);
  ok('until its own file arrives the plain row still says what it is, with no send', /<span class="ai-kind">estimate_draft</.test(plain) && /DRAFT roof estimate/.test(plain) && !/sms:|mailto:/.test(plain) && !/<img|<b>x/.test(plain));
  // The real page: the row the inbox drew is swapped for the DRAFT row, read once; other rows are left alone.
  const drawn = [{ kind: 'estimate_draft', id: 'aiItem-d1' }, { kind: '📝 Note', id: 'aiItem-n1' }].map((r) => ({ id: r.id, isConnected: true, outerHTML: 'as drawn', querySelector: () => ({ textContent: r.kind }) }));
  const reads = []; inbox.w.doc = (_db, c, id) => c + '/' + id; inbox.w.getDoc = async (p) => { reads.push(p); return { exists: () => true, data: () => evil }; };
  await inbox.ui.dress({ querySelectorAll: () => drawn });
  const html = drawn[0].outerHTML;
  ok('the inbox swaps in the DRAFT row for that item only', html !== 'as drawn' && drawn[1].outerHTML === 'as drawn' && reads.join() === 'agent_inbox/d1', reads);
  ok('the inbox row says DRAFT, not approved, the packages, the roof, what was not given', /DRAFT estimate/.test(html) && /not approved, not sent/.test(html) && /Preferred \$[\d,]+ \(picked\)/.test(html) && /Roof area 2400 sq ft/.test(html) && /Not given/.test(html), html);
  ok('bot text on it is escaped', !/<img|<b>x/.test(html));
  ok('its buttons: Toss, Done with it, Open in the Estimate Builder; no send, no text box', /data-ai-act="estimate"/.test(html) && /data-ai-act="dismiss"/.test(html) && !/sms:|mailto:|<textarea/.test(html));
  ok('"Done with it" writes nothing on the customer, and it is in no bulk add', inbox.writeFor(evil, 'u', 'e').path === null && inbox.bulkIds([evil], false).length === 0);
  // The owner's own builder, opened on the draft: same facts, today's prices.
  const ownerBuilder = () => { const W = world(true), byId = {};
  W.document.getElementById = (x) => (byId[x] = byId[x] || Object.assign(W.document.createElement('div'), { id: x, children: [], options: [], removeAttribute() {}, replaceChildren() {}, insertBefore: (n) => n, insertAdjacentHTML() {}, after() {}, contains: () => true }));
  W._user = { uid: NBD }; W._leads = [{ id: 'lead1', firstName: 'Pat', lastName: 'Sample', address: '100 Example St' }]; W._companyProfile = JSON.parse(JSON.stringify(PROFILE));
  new Function('window', 'module', read('docs/pro/js/estimate-agent-draft.js'))(W, { exports: {} }); return W; };
  const live = at('agent_inbox/' + g2.json.draft_id);
  let opened = null; const W1 = ownerBuilder(); W1.NBDEstimateAgentDraft.openInBuilder(live, (r) => { opened = r; });
  ok('opening it in the owner\'s builder gives the same total', opened && opened.total === live.estimate.total && opened.changed === false && W1.EstimateV2UI.getState().customer.leadId === 'lead1', opened);
  opened = null; const W2 = ownerBuilder(); W2._companyProfile.pricing.tierRates.better += 50; W2.NBDEstimateAgentDraft.openInBuilder(live, (r) => { opened = r; });
  ok('…and if the prices moved since, the owner is told', opened && opened.changed === true && opened.was === live.estimate.total);
  const bots = (() => { const w = { addEventListener() {} }; w.window = w; vm.runInContext(read('docs/pro/js/agent-bots-settings.js'), vm.createContext({ window: w, document: { readyState: 'loading', addEventListener() {}, getElementById: () => null }, Intl, setInterval: () => 0, setTimeout: () => 0, console })); return w.NBDAgentBots; })();
  const page = (k) => {
    const key = Object.assign({ id: 'k1', botId: 'marcus', active: true, prefix: 'p' }, k);
    const out = [bots.pageHtml({ url: 'u', canManage: true, isNbd: true, enabled: true, planOk: true, toolCatalog: [], customBots: [], bots: [{ botId: 'marcus', name: 'Henry', tools: [] }], keys: [key] })];
    ok('the key row has the Revoke button the switch goes under', /class="ab-key-row"[\s\S]*data-ab-act="revoke" data-ab-id="k1"/.test(out[0]));
    const row = { insertAdjacentHTML: (w, h) => out.push(h) };
    inbox.ui.fill({ querySelectorAll: () => [{ dataset: { abId: 'k1' }, closest: () => row }] }, [key]);
    return out.join('');
  };
  ok('the key row shows the switch, unticked until it is on', /This key may draft roof estimates/.test(page({ draftEstimates: false })) && !/data-ab-draft-key="k1" checked/.test(page({ draftEstimates: false })) && /data-ab-draft-key="k1" checked/.test(page({ draftEstimates: true })));
  ok('…and no switch on a key that can never have it', !/draft roof estimates/.test(page({ draftEstimates: null })) && !/draft roof estimates/.test(page({})));

  console.log('I. wiring');
  ok('functions/estimate-agent-draft.js is the browser file, byte for byte', read('functions/estimate-agent-draft.js') === read('docs/pro/js/estimate-agent-draft.js'));
  const LIST = JSON.parse(read('functions/estimate-engine-files.json'));
  const ui = read('docs/pro/js/estimate-agent-ui.js');
  const bundle = read('docs/pro/js/script-loader.js') + read('docs/pro/dashboard.html') + ui;
  ok('every engine file is one the browser loads too', LIST.files.every((f) => bundle.indexOf('js/' + f + '?v=') !== -1), LIST.files.filter((f) => bundle.indexOf('js/' + f + '?v=') === -1));
  // The two screens fetch the file on use: open the inbox with and without a draft waiting, and load Settings' panel.
  const fetched = async (file, items, run) => {
    const got = [], el = () => ({ querySelector: () => null, remove() {} });
    const w = { addEventListener() {}, location: { search: '' }, _userClaims: { role: 'admin', companyId: NBD }, _user: { uid: NBD }, db: {}, ScriptLoader: { load: async (x) => { got.push(x); } } };
    w.window = w; ['collection', 'where', 'orderBy', 'limit', 'query'].forEach((n) => { w[n] = (...a) => a; });
    w.getDocs = async (q) => (JSON.stringify(q).indexOf('sent_by_owner') !== -1 ? { docs: [] } : { docs: items.map((x, n) => ({ id: 'i' + n, data: () => x })) });
    const document = { readyState: 'complete', body: { appendChild() {}, contains: () => false }, addEventListener() {}, getElementById: () => null, createElement: el, querySelector: () => null };
    vm.runInContext(read(file), vm.createContext({ window: w, document, navigator: { userAgent: 'x' }, setTimeout: () => 0, setInterval: () => 0, clearInterval() {}, console }));
    if (run) await run(w);
    return got.join();
  };
  const FILE = 'js/estimate-agent-ui.js?v=1', openInbox = (w) => w.NBDAgentInbox.open();
  ok('the inbox fetches the DRAFT row\'s file only when a draft is waiting', await fetched('docs/pro/js/agent-inbox.js', [{ kind: 'estimate_draft', status: 'pending', estimate: {} }], openInbox) === FILE && await fetched('docs/pro/js/agent-inbox.js', [{ kind: 'note', status: 'pending', text: 'x' }], openInbox) === '');
  ok('Settings fetches the switch\'s file', await fetched('docs/pro/js/prod-flags-panel.js', []) === FILE);
  ok('neither draft file is in the dashboard\'s first load', read('docs/pro/dashboard.html').indexOf('estimate-agent') === -1);
  ok('the new function is in the map a running function loads from', JSON.parse(read('functions/function-map.json')).draftEstimatePdf === './estimate-draft-pdf');
  const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'engine-'));
  fs.mkdirSync(path.join(tmp, 'functions')); fs.mkdirSync(path.join(tmp, 'docs/pro/js'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'functions/estimate-engine-files.json'), read('functions/estimate-engine-files.json'));
  LIST.files.forEach((f) => fs.writeFileSync(path.join(tmp, 'docs/pro/js', f), read('docs/pro/js/' + f)));
  const { copy } = require(path.join(ROOT, 'scripts', 'copy-estimate-engine.js'));
  copy(tmp, () => {});
  ok('the deploy step copies the engine exactly', LIST.files.every((f) => fs.readFileSync(path.join(tmp, 'functions/estimate-engine', f), 'utf8') === read('docs/pro/js/' + f)));
  fs.writeFileSync(path.join(tmp, 'docs/pro/js', LIST.files[3]), '');
  let threw = false; try { copy(tmp, () => {}); } catch (_) { threw = true; }
  ok('…and fails the deploy when a file is empty', threw);
  const fb = JSON.parse(read('firebase.json'));
  ok('firebase.json runs it before a functions deploy, and the copy is never committed', fb.functions[0].predeploy.join() === 'node scripts/copy-estimate-engine.js' && /^functions\/estimate-engine\/$/m.test(read('.gitignore')));
  const dec = require(path.join(ROOT, 'scripts', 'functions-deploy-decision.js'));
  ok('a pricing change redeploys the server\'s copy', typeof dec.isFunctionInput !== 'function' || (LIST.files.every((f) => dec.isFunctionInput('docs/pro/js/' + f)) && !dec.isFunctionInput('docs/pro/js/ui.js')));
  ok('the link has its rewrite and its function', fb.hosting.rewrites.some((r) => r.source === '/api/draft-estimate-pdf' && r.function.functionId === 'draftEstimatePdf') && /exports\.draftEstimatePdf = /.test(read('functions/index.js')));
  const hbs = read('functions/print/templates/estimate.hbs');
  const draftBlock = hbs.slice(hbs.indexOf('{{#if draft}}'), hbs.indexOf('{{else}}', hbs.indexOf('{{#if draft}}')));
  ok('the draft paper has no signature line and says it is not an offer', /not an offer/.test(draftBlock) && !/sig-line/.test(draftBlock) && /sig-line/.test(hbs.slice(hbs.indexOf(draftBlock) + draftBlock.length)));
  const src = ['estimate-draft.js', 'estimate-draft-logic.js', 'estimate-engine.js', 'estimate-draft-pdf.js'].map((f) => read('functions/' + f)).join('\n').replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '');
  ok('none of the new server files deletes, sends or writes an estimate, a customer, a price or a setting', !/\.delete\(|sendMail|resend|twilio|messages\.create|tx\.set\(|\.add\(|\.set\((?!')/i.test(src), (src.match(/.{30}(\.delete\(|sendMail|resend|twilio|messages\.create|tx\.set\(|\.add\(|\.set\((?!')).{10}/i) || [])[0]);

  console.log('J. what the first real draft showed (2026-12-30)');
  // The record it was made on: "cash" on the customer, and a job called "Insurance". It got through.
  const job = (o) => S('leads/lead1/jobs/j9', Object.assign({ companyId: NBD, userId: NBD, title: 'Roof', stage: 'new', jobType: 'cash' }, o));
  const stopped = async (label, prep, re) => { seed(); prep(); const r = await make(); ok('no draft: ' + label, r.isError && re.test(r.text) && drafts().length === 0, r.text); };
  await stopped('a cash customer with a job titled "Insurance"', () => job({ title: 'Insurance' }), /job titled "Insurance", so it may be an insurance job/);
  for (const [what, o] of [['typed insurance', { jobType: 'insurance' }], ['paid by an insurance claim', { fundingType: 'insurance_claim' }], ['paid by insurance plus an upgrade', { fundingType: 'insurance_plus_upgrade' }],
    ['with a carrier', { insCarrier: 'Sample Mutual' }], ['with a claim number', { claimNumber: 'C-9' }], ['with a claim status', { claimStatus: 'Filed' }], ['at an insurance stage', { stage: 'claim_filed' }], ['finished, but an insurance job', { stage: 'closed', jobType: 'insurance' }]]) {
    await stopped('a cash customer whose other job is ' + what, () => job(o), /has an insurance job/);
  }
  await stopped('a cash customer with a claim on file', () => S('leads/lead1', Object.assign({}, at('leads/lead1'), { claimNumber: 'C-7' })), /has an insurance job/);
  await stopped('the jobs cannot be read', () => { DOWN = ['leads/lead1/jobs']; }, /could not be ruled out and nothing was drafted/);
  seed(); job({ jobType: 'insurance', deleted: true });
  ok('a deleted job does not count, and plain cash jobs still draft', !(await make()).isError);
  seed(); const j1 = await make({}, Object.assign({ county: 'kenton-ky', pipes: 3 }, ROOF)); const jid = j1.json.draft_id;
  job({ claimNumber: 'C-9' });
  const chg = await tool(HENRY, 'draft_estimate', { work: 'full_roof_replacement', draft_id: jid, roof: { pipes: 4 } }), prv = await tool(HENRY, 'draft_estimate_pdf', { draft_id: jid });
  ok('a job that turns into insurance while the draft waits stops its changes and its PDF', chg.isError && prv.isError && /insurance job/.test(chg.text + prv.text) && at('agent_inbox/' + jid).estimate.inputs.pipes === 3);

  const saved = at('agent_inbox/' + jid), mm = saved.estimate.math, cts = (v) => Math.round(v * 100);
  ok('the draft keeps how its price was worked out: squares after waste at the saved rate', mm.roofSqft === 2400 && mm.wastePct > 0 && mm.squares === Math.round(2400 * (1 + mm.wastePct / 100)) / 100 && mm.perSquare === RATES.better && cts(mm.charges[0].amount) === Math.round(mm.squares * RATES.better * 100), mm);
  const adds = (m) => m.charges.reduce((n, x) => n + cts(x.amount), 0) === cts(m.subtotal) && cts(m.tax) === Math.round(cts(m.subtotal) * m.taxRate) && cts(m.subtotal) + cts(m.tax) + cts(m.rounding) === cts(m.total);
  ok('charges add up to the subtotal; subtotal + tax + rounding is the total', adds(mm) && mm.total === saved.estimate.total && mm.taxRate > 0, mm);
  ok('its scope is the lines the PDF counts', String(mm.scope.length) === (await Engine.priceDraft(Object.assign({}, base, { profile: PROFILE, inputs: saved.estimate.inputs }))).payload.stats[0].value && mm.scope.every((l) => l.name && l.qty > 0));
  for (const [pname, profile, settings] of profiles) {
    const all7 = []; for (const [, inputs] of roofs) all7.push((await Engine.priceDraft(Object.assign({}, base, { profile, settings, inputs }))));
    ok(pname + ': it adds up on every roof above, each charge named', all7.every((r) => adds(r.math) && r.math.total === r.total && r.math.charges.every((x) => /^[A-Z]/.test(x.label) && x.label !== 'Other charges')), all7.map((r) => r.math.charges));
  }
  ok('no cost or margin in it, and the bot is not told the rate', !/cost|margin|profit|markup/i.test(JSON.stringify(mm)) && !/perSquare|charges|"scope"/.test(j1.text));
  const jrow = inbox.ui.rowHtml(Object.assign({ id: 'd7' }, saved), 'Pat');
  ok('the owner\'s row shows squares billed, every charge, the tax rate and amount, and the scope lines', /Squares billed:<\/b> [\d.]+ \(2,400 sq ft plus \d+% waste\)/.test(jrow) && /Charges:<\/b> Roof package \$/.test(jrow) && /Tax:<\/b> 6%, \$[\d,.]+/.test(jrow) && new RegExp('Scope, ' + mm.scope.length + ' lines:').test(jrow), jrow);
  ok('a draft saved before this shows as it did', !/Squares billed/.test(inbox.ui.rowHtml(Object.assign({}, evil, { estimate: Object.assign({}, evil.estimate, { math: undefined }) }), 'Pat')));
  // The owner's own check, when the row is drawn and again when the draft is opened.
  vm.runInNewContext(read('docs/pro/js/estimate-agent-draft.js'), { window: inbox.w });
  inbox.w.NBDJurisdiction = require(path.join(ROOT, 'functions', 'ky-insurance-law.js'));
  let jobsNow = [{ id: 'j1', title: 'Insurance', jobType: 'cash' }]; inbox.w.NBDJobs = { loadLead: async () => jobsNow };
  ok('the owner is told when the customer has an insurance job', /job titled "Insurance"/.test(await inbox.ui.insuranceNote('lead1')));
  let asked = ''; inbox.w.nbdConfirm = async (m) => { asked = m; return false; };
  inbox.ui.rowHtml(Object.assign({ id: 'd7' }, saved), 'Pat');
  ok('…and asked before the draft opens; no means it stays closed', (await inbox.ui.openEstimate('d7')) === false && /may be an insurance job.*cash estimate/.test(asked), asked);
  jobsNow = [{ id: 'j1', title: 'Roof', jobType: 'cash' }];
  ok('…and a cash customer gets no warning', (await inbox.ui.insuranceNote('lead1')) === '');

  const DR = require(path.join(ROOT, 'functions', 'deposit-rule.js'));
  let over = 0, n = 0;
  for (const p of (await Promise.all(roofs.map(([, inputs]) => Engine.priceDraft(Object.assign({}, base, { profile: PROFILE, inputs }))))).flatMap((r) => r.packages)) {
    const d = DR.compute({ total: p.total, mode: 'cash', address: '1 Example St, Covington, KY 41011' }); n++;
    if (d.depositCents * 2 > d.totalCents || d.depositCents + d.balanceCents !== d.totalCents) over++;
  }
  ok('no package\'s "50%" deposit is more than half, and deposit + balance is the total', n === 35 && over === 0, over);

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

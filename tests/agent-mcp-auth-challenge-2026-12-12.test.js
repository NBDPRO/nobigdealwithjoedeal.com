#!/usr/bin/env node
/**
 * The bot door's 401 challenge and OAuth discovery answers (Joe's live test,
 * 2026-12-12; documentation/qa/crm-live-test-2026-12-12/BUG-LOG.md, "Bot
 * connectors"). Six connectors failed with "MCP error -32000: Connection
 * closed" after OAuth discovery. /api/mcp takes only a static per-bot key
 * (Authorization: Bearer nbdk_…) and has no OAuth server.
 *
 *   A. a 401 with no key carries WWW-Authenticate: Bearer realm="nbd-crm"
 *      (RFC 6750 §3), with no error code
 *   B. a 401 for a key that was sent and refused (unknown, revoked) carries
 *      the same realm plus error="invalid_token"
 *   C. a working key still answers 200 and tools/list returns only that
 *      bot's role tools, for all 8 house bots; no challenge header on success
 *   D. /.well-known/oauth-* (bare and path-suffixed) answer a JSON 404, also
 *      when the env kill switch is on, and never touch a key
 *   E. firebase.json rewrites both discovery globs to crmMcp, after
 *      /.well-known/atproto-did and without shadowing it
 *   F. no OAuth server was built: no authorize / token / register handler
 *
 * The real handler runs over an in-memory Firestore (firebase-admin stubbed
 * through Module._load), as tests/agent-door-hardening-2026-11-25.test.js
 * does, so this is a plain node-bucket suite. Fake keys are built at runtime.
 * Run: node tests/agent-mcp-auth-challenge-2026-12-12.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const Module = require('module');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label + (detail ? ' — ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : '')); failed++; }
}

function fakeDb() {
  const docs = new Map();
  let auto = 0;
  const snap = (p) => ({ id: p.split('/').pop(), ref: mk(p), exists: docs.has(p), data: () => docs.get(p) });
  function mk(p) {
    return {
      id: p.split('/').pop(), path: p,
      get: async () => snap(p),
      set: async (v, o) => { docs.set(p, o && o.merge ? Object.assign({}, docs.get(p) || {}, v) : Object.assign({}, v)); },
      update: async (v) => { docs.set(p, Object.assign({}, docs.get(p) || {}, v)); },
      collection: (n) => coll(p + '/' + n),
    };
  }
  function query(cp, filters, lim) {
    return {
      where: (f, op, v) => query(cp, filters.concat([[f, op, v]]), lim),
      orderBy: () => query(cp, filters, lim),
      limit: (n) => query(cp, filters, n),
      get: async () => {
        const depth = cp.split('/').length + 1;
        const rows = [...docs.keys()].filter((k) => k.startsWith(cp + '/') && k.split('/').length === depth
          && filters.every(([f, op, v]) => op === '==' && docs.get(k)[f] === v)).slice(0, lim || 1e9).map(snap);
        return { docs: rows, size: rows.length, empty: rows.length === 0, forEach: (fn) => rows.forEach(fn) };
      },
    };
  }
  function coll(cp) {
    const next = () => 'auto' + String(++auto).padStart(10, '0');
    return Object.assign(query(cp, [], null), {
      doc: (id) => mk(cp + '/' + (id || next())),
      add: async (v) => { const r = mk(cp + '/' + next()); await r.set(v); return r; },
    });
  }
  return { docs, doc: mk, collection: coll, runTransaction: async (fn) => fn({ get: (r) => r.get(), set: (r, v, o) => r.set(v, o), update: (r, v) => r.update(v) }) };
}

const DB = fakeDb();
const NBD = '1phDvAVXHSg82wDLegAbQFq14Ci1';
let keyReads = 0;
const origLoad = Module._load;
Module._load = function (request) {
  if (request === 'firebase-admin/firestore') {
    return { getFirestore: () => Object.assign({}, DB, { collection: (n) => { if (n === 'agent_keys') keyReads++; return DB.collection(n); } }), FieldValue: { serverTimestamp: () => ({ toMillis: () => Date.now() }) } };
  }
  if (request === 'firebase-admin/auth') return { getAuth: () => ({ getUser: async (uid) => ({ uid, disabled: false, customClaims: { role: 'admin' } }) }) };
  if (/upstash-ratelimit$/.test(request)) return { enforceRateLimit: async () => ({ count: 1 }) };
  return origLoad.apply(this, arguments);
};
const L = require(path.join(ROOT, 'functions', 'agent-mcp-logic.js'));
const M = require(path.join(ROOT, 'functions', 'agent-mcp.js'));
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

const HOUSE = ['cos', 'marcus', 'quinn', 'tucker', 'frank', 'theo', 'dana', 'priya'];
const fakeKey = (bot) => ['nbdk', 'test', bot, 'x'.repeat(30)].join('_').slice(0, 60);
const KEYS = {};
HOUSE.forEach((b) => {
  KEYS[b] = fakeKey(b);
  DB.docs.set('agent_keys/' + sha(KEYS[b]), { botId: b, botName: b, companyId: NBD, active: true, prefix: KEYS[b].slice(0, 9), createdBy: NBD });
});
const REVOKED = fakeKey('revoked');
DB.docs.set('agent_keys/' + sha(REVOKED), { botId: 'marcus', botName: 'marcus', companyId: NBD, active: false, prefix: REVOKED.slice(0, 9), createdBy: NBD });
const UNKNOWN = fakeKey('unknown');

async function http(opts) {
  const o = opts || {};
  const headers = {};
  if (o.auth !== undefined) headers.authorization = o.auth;
  const req = { method: o.method || 'POST', path: o.path || '/api/mcp', headers, body: o.body,
    get(h) { return this.headers[String(h).toLowerCase()]; }, header(h) { return this.get(h); } };
  const res = { code: 200, body: null, hdr: {}, set(k, v) { this.hdr[k] = v; return this; }, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; }, end() { return this; }, send(b) { this.body = b; return this; } };
  await M.crmMcp(req, res);
  return res;
}
const rpc = (method) => ({ jsonrpc: '2.0', id: 1, method, params: {} });

(async () => {
  console.log('A. 401 with no key');
  const none = await http({ body: rpc('initialize') });
  ok('no Authorization header → 401', none.code === 401, none.code);
  ok('…with WWW-Authenticate: Bearer realm="nbd-crm", no error code', none.hdr['WWW-Authenticate'] === 'Bearer realm="nbd-crm"', none.hdr['WWW-Authenticate']);
  ok('…and the JSON-RPC body is unchanged (-32001)', none.body && none.body.error && none.body.error.code === -32001);
  const bad = await http({ auth: 'Bearer not-a-bot-key', body: rpc('initialize') });
  ok('a malformed header is the same no-key challenge', bad.code === 401 && bad.hdr['WWW-Authenticate'] === 'Bearer realm="nbd-crm"', bad.hdr);

  console.log('B. 401 for a refused key');
  const rv = await http({ auth: 'Bearer ' + REVOKED, body: rpc('tools/list') });
  ok('a revoked key → 401 with error="invalid_token"', rv.code === 401 && rv.hdr['WWW-Authenticate'] === 'Bearer realm="nbd-crm", error="invalid_token"', [rv.code, rv.hdr]);
  ok('…and the body still says revoked', /revoked/.test(JSON.stringify(rv.body)));
  const un = await http({ auth: 'Bearer ' + UNKNOWN, body: rpc('tools/list') });
  ok('an unknown key → 401 with error="invalid_token"', un.code === 401 && /error="invalid_token"/.test(un.hdr['WWW-Authenticate'] || ''), [un.code, un.hdr]);
  ok('no challenge text echoes the key', ![none, bad, rv, un].some((r) => /nbdk_/.test(String(r.hdr['WWW-Authenticate'] || '') + JSON.stringify(r.body))));

  console.log('C. working keys: all 8 house bots, role tools only');
  for (const b of HOUSE) {
    const init = await http({ auth: 'Bearer ' + KEYS[b], body: rpc('initialize') });
    const list = await http({ auth: 'Bearer ' + KEYS[b], body: rpc('tools/list') });
    const names = ((list.body && list.body.result && list.body.result.tools) || []).map((t) => t.name).sort();
    const want = L.BOTS[b].tools.slice().sort();
    ok(b + ': initialize 200, tools/list = exactly its role tools, no challenge header',
      init.code === 200 && list.code === 200 && names.join() === want.join() && !list.hdr['WWW-Authenticate'], { code: [init.code, list.code], names });
  }

  console.log('D. /.well-known/oauth-* answers a JSON 404');
  const before = keyReads;
  const paths = ['/.well-known/oauth-protected-resource', '/.well-known/oauth-authorization-server', '/.well-known/oauth-protected-resource/api/mcp', '/.well-known/oauth-authorization-server/api/mcp'];
  for (const p of paths) {
    const r = await http({ method: 'GET', path: p });
    ok(p + ' → 404 JSON with error not_found', r.code === 404 && r.body && r.body.error === 'not_found' && typeof r.body.error_description === 'string', [r.code, r.body]);
  }
  const hint = JSON.stringify((await http({ method: 'GET', path: paths[0] })).body);
  ok('the 404 tells the client to send the Bearer key, and names no key value', /Authorization: Bearer/.test(hint) && !/nbdk_/.test(hint), hint);
  process.env.AGENT_MCP_DISABLED = 'true';
  const off = await http({ method: 'GET', path: paths[1] });
  delete process.env.AGENT_MCP_DISABLED;
  ok('still a JSON 404 while the env kill switch is on', off.code === 404 && off.body.error === 'not_found', off.code);
  ok('discovery never reads agent_keys', keyReads === before, keyReads - before);
  const get = await http({ method: 'GET', path: '/api/mcp' });
  ok('a GET on /api/mcp itself is still 405 (not swallowed by the discovery branch)', get.code === 405, get.code);
  const near = await http({ method: 'GET', path: '/.well-known/openid-configuration' });
  ok('only oauth-* paths get the JSON 404', near.code === 405, near.code);

  console.log('E. firebase.json');
  const fb = JSON.parse(fs.readFileSync(path.join(ROOT, 'firebase.json'), 'utf8'));
  const rw = fb.hosting.rewrites || [];
  const idx = (src) => rw.findIndex((r) => r.source === src);
  const toMcp = (src) => { const r = rw[idx(src)]; return !!r && !!r.function && r.function.functionId === 'crmMcp'; };
  ok('/.well-known/oauth-* and /.well-known/oauth-*/** rewrite to crmMcp', toMcp('/.well-known/oauth-*') && toMcp('/.well-known/oauth-*/**'));
  ok('/.well-known/atproto-did keeps its own rule, first', idx('/.well-known/atproto-did') !== -1 && idx('/.well-known/atproto-did') < idx('/.well-known/oauth-*'));
  ok('/api/mcp still rewrites to crmMcp', toMcp('/api/mcp'));

  console.log('F. no OAuth server');
  const src = fs.readFileSync(path.join(ROOT, 'functions', 'agent-mcp.js'), 'utf8');
  ok('no authorize / token / register endpoint or OAuth metadata document', !/authorization_endpoint|token_endpoint|registration_endpoint|\/authorize['"]|\/oauth\/token/.test(src));

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

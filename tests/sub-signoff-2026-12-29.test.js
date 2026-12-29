/**
 * sub-signoff-2026-12-29.test.js: a sub reads one job sheet by link and says they read it (ADD-07, flag subSignoff),
 * and a private paper is not drawn until someone opens it. Drives the REAL handlers (functions/sub-signoff.js) on a fake
 * Firestore, the real page script on a small stand-in for the browser, and the office panel's HTML.
 *
 * Zero deps: firebase packages are stubbed. Everyone is made up. Run: node tests/sub-signoff-2026-12-29.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const Module = require('module');
const { ok, section, done } = require('./lib/src-kit').suite('Job sheet link for a sub');
const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');

// ── fakes ───────────────────────────────────────────────────────────────
class HttpsError extends Error { constructor(code, message) { super(message); this.code = code; } }
const Timestamp = { fromMillis: (ms) => ({ toMillis: () => ms }) };
let W;
const snap = (p) => ({ exists: !!W[p], ref: ref(p), data: () => (W[p] ? Object.assign({}, W[p]) : undefined) });
function ref(p) {
  return { path: p, get: async () => { if (W.unreadable && p.startsWith(W.unreadable)) throw new Error('unreadable'); return snap(p); },
    set: async (v) => { W[p] = Object.assign({}, v); }, update: async (v) => { W[p] = Object.assign({}, W[p], v); } };
}
const query = (name, f) => ({
  where: (k, op, v) => query(name, f.concat([[k, v]])),
  get: async () => ({ docs: Object.keys(W).filter((k) => k.startsWith(name + '/') && f.every(([a, b]) => W[k][a] === b)).map(snap) }),
});
let lock = Promise.resolve();
const DB = { doc: ref, collection: (n) => query(n, []), runTransaction: (fn) => {
  const go = lock.then(async () => {
    const writes = [], out = await fn({ get: (r) => r.get(), set: (r, v) => writes.push(() => r.set(v)), update: (r, v) => writes.push(() => r.update(v)) });
    for (const w of writes) await w();
    return out;
  });
  lock = go.catch(() => {});
  return go;
} };
const logs = [], logger = { info: (...a) => logs.push(a), warn: (...a) => logs.push(a), error: (...a) => logs.push(a) };
const STUBS = {
  'firebase-functions/v2/https': { onCall: (o, h) => Object.assign(h, { __opts: o }), onRequest: (o, h) => Object.assign(h, { __opts: o }), HttpsError },
  'firebase-functions/v2': { logger }, 'firebase-admin/firestore': { getFirestore: () => DB, FieldValue: {}, Timestamp },
};
const FILES = {
  [path.join(ROOT, 'functions/integrations/upstash-ratelimit.js')]: { httpRateLimit: async () => true, enforceRateLimit: async () => ({}) },
  [path.join(ROOT, 'functions/shared.js')]: { callableRateLimit: async () => {}, assertNotViewer: (t) => { if (t && t.role === 'viewer') throw new HttpsError('permission-denied', 'view-only'); } },
};
const load = Module._load;
Module._load = function (request, parent, isMain) {
  if (Object.prototype.hasOwnProperty.call(STUBS, request)) return STUBS[request];
  if (request[0] === '.') { const f = Module._resolveFilename(request, parent, isMain); if (FILES[f]) return FILES[f]; }
  return load.apply(this, arguments);
};
const C = require('../functions/sub-signoff.js'), L = require('../functions/sub-signoff-logic.js');

const REP = 'rep-1', CO = 'co-1', SHEET = 'JOB SHEET\nAddress: 12 Main St\nScope: new roof\nAccess: side gate';
function world() {
  W = {
    'feature_flags/_default': {}, ['feature_flags/' + REP]: { subSignoff: true }, ['companyProfile/' + CO]: { brand: { displayName: 'Test Roofing Co' } },
    ['companies/' + CO + '/subs/s1']: { name: 'Sample <b>Crew</b>', phone: '513-555-0100', w9Status: 'none' }, ['companies/' + CO + '/subs/s2']: { name: 'Other Crew' },
    'leads/lead-1': { userId: REP, companyId: CO, firstName: 'Pat', phone: '513-555-0199', jobValue: 1000, stage: 'crew_scheduled', stageRole: 'job', activeJobId: 'j1' },
  };
}
const call = (data, uid, token) => C.subSignoffLink({ auth: uid === null ? null : { uid: uid || REP, token: token || { companyId: CO } }, data: Object.assign({ leadId: 'lead-1', subId: 's1', sheet: SHEET }, data) });
const code = (p) => p.then(() => 'ok', (e) => e.code || String(e));
async function post(body, method) {
  const res = { statusCode: 200, headers: {}, body: null, set(k, v) { this.headers[k] = v; }, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; }, end() {} };
  await C.subSignoffPage({ method: method || 'POST', body, headers: {} }, res);
  return res;
}
const linkOf = (t) => W['sub_signoff_links/' + L.sha256(t)];

(async () => {
  section('The office makes a link');
  world();
  const T = (await call({ action: 'create', days: 3 })).token;
  ok('a long random token, only its hash stored, never logged', /^[A-Z2-9]{24}$/.test(T) && !!linkOf(T) && !JSON.stringify(W).includes(T) && !JSON.stringify(logs).includes(T));
  ok('one sub, one job, three days, the sheet as it reads now', linkOf(T).subId === 's1' && linkOf(T).jobId === 'j1' && linkOf(T).sheet === SHEET && Math.abs(L.ms(linkOf(T).expiresAt) - Date.now() - 3 * L.DAY_MS) < 5000);
  ok('a sub with no W-9 on file still gets one: nothing is blocked', W['companies/' + CO + '/subs/s1'].w9Status === 'none');
  ok('a dollar amount in the sheet is refused', await code(call({ action: 'create', sheet: SHEET + '\nPay $500' })) === 'invalid-argument' && await code(call({ action: 'create', sheet: ' ' })) === 'invalid-argument');
  ok('a sub who is not on this company\'s roster is refused', await code(call({ action: 'create', subId: 'nope' })) === 'failed-precondition');
  const T2 = (await call({ action: 'create', subId: 's2' })).token;
  ok('another sub\'s link leaves this one on', (await call({ action: 'status' })).link.state === 'on' && !!T2);
  const T3 = (await call({ action: 'create' })).token;
  ok('a new link turns this sub\'s old one off', (await post({ action: 'open', token: T })).body.code === 'off' && (await post({ action: 'open', token: T3 })).statusCode === 200);

  section('Who may');
  ok('signed out, a viewer, a teammate who is not an admin, another company', await code(call({ action: 'create' }, null)) === 'unauthenticated'
    && await code(call({ action: 'status' }, REP, { companyId: CO, role: 'viewer' })) === 'permission-denied'
    && await code(call({ action: 'create' }, 'rep-9', { companyId: CO, role: 'sales_rep' })) === 'permission-denied'
    && await code(call({ action: 'create' }, 'x', { companyId: 'co-2', role: 'company_admin' })) === 'permission-denied');
  ok('App Check on the office side', C.subSignoffLink.__opts.enforceAppCheck === true);
  W['feature_flags/' + REP] = {};
  ok('switch off: no new link, one already out refuses, and it can still be turned off', await code(call({ action: 'create' })) === 'failed-precondition' && (await post({ action: 'open', token: T3 })).body.code === 'ended' && (await call({ action: 'revoke' })).revoked === 1);

  section('The sub reads and confirms');
  world();
  const G = (await call({ action: 'create' })).token;
  let r = await post({ action: 'open', token: G });
  ok('company, sub, sheet, the one line and when it ends: nothing else of the job', Object.keys(r.body).sort().join() === 'company,expiresAt,line,ok,sheet,signed,sub,textHash' && r.body.sheet === SHEET && r.body.company === 'Test Roofing Co' && !/0199|1000|"Pat"/.test(JSON.stringify(r.body)) && r.headers['Cache-Control'] === 'no-store');
  ok('the line is a plain receipt', r.body.line === 'I read this job sheet.');
  ok('the hash is of exactly what is shown', r.body.textHash === L.sha256(SHEET + '\n\nI read this job sheet.'));
  const H = r.body.textHash;
  ok('no name, or a page that showed other text, stores nothing', (await post({ action: 'confirm', token: G, name: ' ', textHash: H })).body.code === 'name' && (await post({ action: 'confirm', token: G, name: 'Sam Sample', textHash: 'x' })).body.code === 'reload' && !linkOf(G).signed);
  r = await post({ action: 'confirm', token: G, name: ' Sam <i>Sample ', textHash: H });
  ok('who, when and the hash are stored', r.statusCode === 200 && linkOf(G).signed.name === 'Sam i Sample' && linkOf(G).signed.textHash === H && Math.abs(L.ms(linkOf(G).signed.at) - Date.now()) < 5000);
  await post({ action: 'confirm', token: G, name: 'Someone Else', textHash: H });
  ok('a second tap changes nothing, and opening again shows it', linkOf(G).signed.name === 'Sam i Sample' && (await post({ action: 'open', token: G })).body.signed.name === 'Sam i Sample');
  ok('it never touches the job', JSON.stringify(W['leads/lead-1']).indexOf('sign') === -1 && W['leads/lead-1'].stage === 'crew_scheduled');
  let st = await call({ action: 'status' });
  ok('the office sees who and when, and no token', st.signed.name === 'Sam i Sample' && st.signed.changed === false && !JSON.stringify(st).includes(G));
  ok('...and is told when the sheet has changed since', (await call({ action: 'status', sheet: SHEET + '\nColor: gray' })).signed.changed === true);
  await call({ action: 'revoke' });
  st = await call({ action: 'status' });
  ok('turning the link off keeps the confirmation', st.link.state === 'off' && st.signed.name === 'Sam i Sample' && (await post({ action: 'open', token: G })).body.code === 'off');

  section('When it stops');
  world(); const E = (await call({ action: 'create' })).token, key = 'sub_signoff_links/' + L.sha256(E);
  W['leads/lead-1'].stage = 'closed';
  ok('job closed', (await post({ action: 'open', token: E })).body.code === 'ended' && await code(call({ action: 'create' })) === 'failed-precondition');
  W['leads/lead-1'].stage = 'crew_scheduled'; W['leads/lead-1'].deleted = true;
  ok('customer in the trash', (await post({ action: 'open', token: E })).body.code === 'ended');
  W['leads/lead-1'].deleted = false; W[key].expiresAt = Timestamp.fromMillis(Date.now() - 1);
  ok('run out: no reading and no confirming', (await post({ action: 'open', token: E })).body.code === 'expired' && (await post({ action: 'confirm', token: E, name: 'Sam', textHash: W[key].textHash })).body.code === 'expired');
  ok('a wrong or odd token, and GET', (await post({ action: 'open', token: 'A'.repeat(24) })).statusCode === 404 && (await post({ action: 'open', token: '../x' })).statusCode === 404 && (await post({}, 'GET')).statusCode === 405);
  world(); const U = (await call({ action: 'create' })).token; W.unreadable = 'feature_flags/';
  ok('a switch that cannot be read is never a yes', (await post({ action: 'open', token: U })).statusCode === 500);

  section('The page');
  const HTML = read('docs/pro/job-sheet.html'), PAGE = read('docs/pro/js/pages/job-sheet.js');
  function open(answer) {
    const els = {}, posts = [];
    (HTML.match(/<[^>]*\sid="[^"]+"[^>]*>/g) || []).forEach((t) => { const id = t.match(/id="([^"]+)"/)[1]; els[id] = { hidden: /\shidden/.test(t), textContent: '', value: '', on: {}, addEventListener(n, f) { this.on[n] = f; } }; });
    const win = { location: { hash: '#' + G, reload() {} }, document: { getElementById: (id) => els[id] }, addEventListener() {}, scrollTo() {}, setTimeout: () => 1, clearTimeout() {},
      fetch: async (url, o) => { posts.push({ url, o, b: JSON.parse(o.body) }); const a = answer(posts.length); if (!a) throw new Error('no signal'); return { status: a.status, json: async () => a.body }; } };
    vm.runInNewContext(PAGE, { window: win, AbortController });
    const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((x) => setImmediate(x)); };
    return { els, posts, settle, confirm: async (name) => { els.jsName.value = name; els.jsForm.on.submit({ preventDefault() {} }); await settle(); } };
  }
  const GOOD = { status: 200, body: { ok: true, company: 'Test Roofing Co', sub: 'Sample Crew', sheet: SHEET, line: 'I read this job sheet.', textHash: H, expiresAt: Date.UTC(2027, 0, 12, 17), signed: null } };
  let p = open((n) => (n === 1 ? GOOD : { status: 200, body: { ok: true, signed: { name: 'Sam Sample', at: Date.UTC(2027, 0, 10, 17) } } })); await p.settle();
  ok('shows the company, the sheet as text and the form', p.els.jsCompany.textContent === 'Test Roofing Co' && p.els.jsSheet.textContent === SHEET && !p.els.jsForm.hidden && p.els.jsMsg.hidden);
  await p.confirm('Sam Sample');
  ok('sends the name and the hash to this site only, then says it is done', p.posts[1].url === '/api/job-sheet' && p.posts[1].b.name === 'Sam Sample' && p.posts[1].b.textHash === H && p.posts[1].o.credentials === 'omit' && p.els.jsForm.hidden && /^Confirmed by Sam Sample on January 10/.test(p.els.jsDone.textContent));
  p = open((n) => (n === 1 ? GOOD : null)); await p.settle(); await p.confirm('Sam');
  ok('no signal on Confirm: says so beside the button, the form stays', !p.els.jsForm.hidden && /Check your signal/.test(p.els.jsErr.textContent) && !p.els.jsErr.hidden && p.els.jsGo.disabled === false);
  p = open(() => ({ status: 410, body: { code: 'off', error: 'This link was turned off.' } })); await p.settle();
  ok('a dead link: the server\'s words, no form', p.els.jsMsg.textContent === 'This link was turned off.' && p.els.jsForm.hidden && p.els.jsReload.hidden);
  ok('all text goes in as text, nothing is kept or loaded from elsewhere, no company is named', !/innerHTML|insertAdjacentHTML|localStorage|sessionStorage|console\.|(?:src|href)="(?:https?:)?\/\/|No Big Deal/i.test(HTML + PAGE));
  const hdr = JSON.parse(read('firebase.json')).hosting, site = (Array.isArray(hdr) ? hdr : [hdr]).find((h) => (h.headers || []).some((x) => x.source === '/pro/job-sheet'));
  const mine = site.headers.find((x) => x.source === '/pro/job-sheet').headers, val = (k) => mine.find((x) => x.key === k).value;
  ok('never cached, never indexed, no referrer, and it can only talk to this site', /no-store/.test(val('Cache-Control')) && /noindex/.test(val('X-Robots-Tag')) && val('Referrer-Policy') === 'no-referrer' && /default-src 'none'/.test(val('Content-Security-Policy')) && !/https:/.test(val('Content-Security-Policy')));

  section('The office panel');
  const O = require('../docs/pro/js/sub-signoff.js'), PW = require('../docs/pro/js/sub-paperwork-logic.js');
  const base = { sub: { id: 's1', name: 'Sample Crew' }, link: null, signed: null, url: '', days: 7, papers: '' }, at = Date.UTC(2027, 0, 12, 17);
  ok('no sub picked: says so', /Pick a sub/.test(O.bodyHtml(Object.assign({}, base, { sub: null }))));
  let h = O.bodyHtml(Object.assign({}, base, { papers: O.paperLine(PW.chipsFor({ w9Status: 'none' }, '2027-01-01')) }));
  ok('missing papers warn, and the button is still there', /W-9: Missing/.test(h) && /You can still use this sub/.test(h) && /data-sso-act="make">/.test(h));
  ok('papers in order: no line', O.paperLine([{ rank: 0, label: 'W-9', text: 'On file' }]) === '');
  h = O.bodyHtml(Object.assign({}, base, { link: { state: 'on', expiresAt: at }, signed: { name: '<img>', at, changed: true }, url: 'https://x.test/pro/job-sheet#T' }));
  ok('confirmed by whom, sheet changed since, copy only, names escaped', /&lt;img&gt; confirmed they read the job sheet on Jan 12/.test(h) && /has changed since then/.test(h) && /data-sso-act="copy"/.test(h) && !/<img/.test(h));

  section('Off, and private papers');
  ok('the panel loads only with the switch on, never for a viewer', /canWrite\(\) && window\.NBDFlags\?\.enabled\('subSignoff'\)\) window\.ScriptLoader\.load\('\/pro\/js\/sub-signoff\.js/.test(read('docs/pro/js/production.js')));
  ok('no browser reads or writes a link record', /match \/sub_signoff_links\/\{tokenHash\} \{\s*allow read, write: if false;/.test(read('firestore.rules')));
  ok('a W-9 photo is not drawn in the list: it opens only on a tap', !/thumbsHtml|hydrate/.test(read('docs/pro/js/sub-paperwork.js')));
  done();
})().catch((e) => { console.error(e); process.exit(1); });

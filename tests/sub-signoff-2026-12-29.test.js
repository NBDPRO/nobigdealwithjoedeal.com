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
    'leads/lead-1': { userId: REP, companyId: CO, firstName: 'Pat', phone: '513-555-0199', jobValue: 1000, stage: 'crew_scheduled', stageRole: 'job', activeJobId: 'j1', subId: 's1', address: '12 Main St' },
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
  let r;
  section('The office makes a link');
  world();
  const T = (await call({ action: 'create', days: 3 })).token;
  ok('a long random token, only its hash stored, never logged', /^[A-Z2-9]{24}$/.test(T) && !!linkOf(T) && !JSON.stringify(W).includes(T) && !JSON.stringify(logs).includes(T));
  ok('one sub, one job, three days, the sheet as it reads now', linkOf(T).subId === 's1' && linkOf(T).jobId === 'j1' && linkOf(T).sheet === SHEET && Math.abs(L.ms(linkOf(T).expiresAt) - Date.now() - 3 * L.DAY_MS) < 5000);
  ok('a sub with no W-9 on file still gets one: nothing is blocked', W['companies/' + CO + '/subs/s1'].w9Status === 'none');
  const why = (p) => p.then(() => 'ok', (e) => e.message), PRIVATE = 'The job sheet has private details in it. Take them out first.';
  Object.assign(W['leads/lead-1'], { email: 'pat@example.com', altPhone: '+1 (513) 555-0188' });
  const typed = ['Pay $500', 'crew pay 850 dollars', 'margin 20%', '20% margin', 'cost USD 300', 'Cost: 1,200', 'pay the crew 850', 'pago 300', 'call 513-555-0199', 'call 5135550199', '555.0188', 'write PAT@example.com',
    'Gate code 4821', 'Gate: 4821#', 'door code is #77-31', 'Lockbox on the rail, combo 0-4-2', 'garage keypad 1234*', 'Alarm code: 90210', 'Código del portón 4821', 'gate\ncode: 4821'];
  const got = []; for (const t of typed) got.push(await why(call({ action: 'create', sheet: SHEET + '\n' + t })));
  ok('money in any form, a gate, door or lockbox code, and the customer\'s own phone or email, are refused', got.every((m) => m === PRIVATE), typed.filter((t, i) => got[i] !== PRIVATE));
  const work = ['Leave a margin of 2 in at the eave', '20 SQ Timberline', 'Pay attention to 2 skylights', 'Gate on the left side, 4 ft wide', 'Gate code: ask the office', '2 garage doors, 16 ft', 'Door 3 flashing, 10 ft', 'Keypad by the garage', 'Build to code, 6 nails a shingle', 'Color code 4471', 'Ice and water per code R905', 'Supplier 513-555-0123', 'Start 8 AM, 3 days', '18 ft drip edge'];
  ok('ordinary work lines, and a supplier\'s phone, are not', work.every((t) => L.cleanSheet(SHEET + '\n' + t, W['leads/lead-1']).ok), work.filter((t) => !L.cleanSheet(SHEET + '\n' + t, W['leads/lead-1']).ok));
  ok('an empty sheet is refused', await code(call({ action: 'create', sheet: ' ' })) === 'invalid-argument');
  ok('a sub who is not on this company\'s roster is refused', await code(call({ action: 'create', subId: 'nope' })) === 'failed-precondition');
  ok('a sub who is not the one on this job is refused', await code(call({ action: 'create', subId: 's2' })) === 'failed-precondition');
  W['leads/lead-1'].subId = 's2';
  const T2 = (await call({ action: 'create', subId: 's2' })).token;
  ok('another sub on the job: the first one\'s link stops, the new one works', (await post({ action: 'open', token: T })).body.code === 'ended' && (await post({ action: 'open', token: T2 })).statusCode === 200);
  W['leads/lead-1'].subId = 's1';
  ok('...and neither touches the other\'s record', (await call({ action: 'status' })).link.state === 'on');
  const T3 = (await call({ action: 'create' })).token;
  ok('a new link turns this sub\'s old one off', (await post({ action: 'open', token: T })).body.code === 'off' && (await post({ action: 'open', token: T3 })).statusCode === 200);

  section('The right job, and a name at the top');
  world();
  W['leads/lead-1/jobs/j2'] = { stage: 'crew_scheduled', stageRole: 'job' };
  ok('a second job never gets the main job\'s sheet', await why(call({ action: 'create', jobId: 'j2' })) === 'This job sheet is for the job on the customer\'s card. Open that job to make a link.' && !Object.keys(W).some((k) => k.startsWith('sub_signoff_links/')));
  ok('...and nothing is compared for it', (await call({ action: 'status', jobId: 'j2' })).jobId === 'j2');
  ok('a job id that cannot be read is refused, never swapped for another job', await code(call({ action: 'create', jobId: '../j1' })) === 'invalid-argument' && await code(call({ action: 'status', jobId: 7 })) === 'invalid-argument');
  W['leads/lead-1'].address = ' ';
  ok('no address yet: no link, so a homeowner\'s name is never the title', /no address yet/.test(await why(call({ action: 'create' }))));
  W['leads/lead-1'].address = '12 Main St'; W['companyProfile/' + CO] = {};
  ok('no company name to show: no link', /company name could not be read/.test(await why(call({ action: 'create' }))));
  W['companies/' + CO] = { name: 'Test Roofing' };
  const N = (await call({ action: 'create' })).token; delete W['companies/' + CO];
  ok('the name it was made with shows when today\'s cannot be read', (await post({ action: 'open', token: N })).body.company === 'Test Roofing');
  const OWNER = require('../functions/tenant-ops-logic.js').NBD_OWNER_UID;
  Object.assign(W['leads/lead-1'], { companyId: OWNER }); W['companies/' + OWNER + '/subs/s1'] = { name: 'Sample Crew' }; W['companyProfile/' + OWNER] = { brand: { legalName: 'Some Legal Name LLC' } };
  ok('the owner\'s own company shows its public name', (await post({ action: 'open', token: (await call({ action: 'create' }, REP, { companyId: OWNER })).token })).body.company === 'No Big Deal Home Solutions');

  section('Insurance that has ended');
  world();
  const roster = 'companies/' + CO + '/subs/s1', day = (n) => new Date(Date.now() + n * L.DAY_MS).toISOString().slice(0, 10), clean = Object.assign({}, W[roster]);
  const papers = (f) => { W[roster] = Object.assign({}, clean, f); }, ENDED = 'Sub insurance has ended. This sub can\'t work until a current certificate is on file.';
  papers({ insuranceExpiry: day(40), wcExpiry: day(40) });
  const I = (await call({ action: 'create' })).token;
  for (const [what, f] of [['liability', { insuranceExpiry: day(-3) }], ['liability in the tracker alone', { glExpiry: day(-3) }], ['workers\' comp', { glExpiry: day(40), wcExpiry: day(-3) }]]) {
    papers(f);
    ok(what + ' ended: no link, and the office is told', await why(call({ action: 'create' })) === ENDED && (await call({ action: 'status' })).lapsed === true);
  }
  r = await post({ action: 'open', token: I });
  ok('...a link already out stops, and says nothing about insurance', r.body.code === 'ended' && !/insur|certif/i.test(JSON.stringify(r.body)));
  ok('...and it can still be turned off', (await call({ action: 'revoke' })).revoked === 1);
  papers({ glExpiry: day(5), wcExpiry: day(-3), wcExempt: true, licenseRequired: true, licenseExpiry: day(-3) });
  ok('ending soon, exempt from workers\' comp, or another paper: a link, as before', (await call({ action: 'status' })).lapsed === false && !!(await call({ action: 'create' })).token);
  papers({});
  ok('nothing on file is a warning, not a stop', (await call({ action: 'status' })).lapsed === false && !!(await call({ action: 'create' })).token);
  papers({ glExpiry: day(-3), insuranceExpiry: day(300) });
  ok('a current certificate typed on the roster opens it again', !!(await call({ action: 'create' })).token);
  world(); const T5 = (await call({ action: 'create' })).token;

  section('Another sub while a second job is on the card');
  W['leads/lead-1/jobs/j1'] = { stage: 'crew_scheduled', stageRole: 'job' }; W['leads/lead-1/jobs/j2'] = { stage: 'crew_scheduled', stageRole: 'job' };
  Object.assign(W['leads/lead-1'], { activeJobId: 'j2' });
  ok('the second job opened, same sub: the first job\'s link still works', (await post({ action: 'open', token: T5 })).statusCode === 200);
  W['leads/lead-1'].subId = 's2';
  ok('another sub put on since: it stops, whichever job is on the card', (await post({ action: 'open', token: T5 })).body.code === 'ended');
  Object.assign(W['leads/lead-1'], { activeJobId: 'j1', subId: 's1' });

  section('Who may');
  ok('signed out, a viewer, a teammate who is not an admin, another company', await code(call({ action: 'create' }, null)) === 'unauthenticated'
    && await code(call({ action: 'status' }, REP, { companyId: CO, role: 'viewer' })) === 'permission-denied'
    && await code(call({ action: 'create' }, 'rep-9', { companyId: CO, role: 'sales_rep' })) === 'permission-denied'
    && await code(call({ action: 'create' }, 'x', { companyId: 'co-2', role: 'company_admin' })) === 'permission-denied');
  ok('App Check on the office side', C.subSignoffLink.__opts.enforceAppCheck === true);
  W['feature_flags/' + REP] = {};
  ok('switch off: no new link, one already out refuses, and it can still be turned off', await code(call({ action: 'create' })) === 'failed-precondition' && (await post({ action: 'open', token: T5 })).body.code === 'ended' && (await call({ action: 'revoke' })).revoked === 1);

  section('The sub reads and confirms');
  world();
  const G = (await call({ action: 'create' })).token;
  r = await post({ action: 'open', token: G });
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
  ok('...and when today\'s sheet cannot be compared', (await call({ action: 'status', sheet: SHEET + '\nmargin 20%' })).signed.changed === null && (await call({ action: 'status', sheet: '' })).signed.changed === null);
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
  ok('sends the name and the hash to this site only, then says it is done', p.posts[1].url === '/api/job-sheet' && p.posts[1].b.name === 'Sam Sample' && p.posts[1].b.textHash === H && p.posts[1].o.credentials === 'omit' && p.els.jsForm.hidden && /^Confirmed by Sam Sample on January 10, 2027.*[A-Z]{3}\. You can close/.test(p.els.jsDone.textContent));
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
  ok('missing papers warn, and the button is still there', /W-9: Missing/.test(h) && /Check with your insurance agent before they work\./.test(h) && /data-sso-act="make">/.test(h));
  const chips = PW.chipsFor({ w9Status: 'requested', glExpiry: '2026-12-30', wcExpiry: '2027-01-10', licenseRequired: true, licenseExpiry: '2026-12-01' }, '2027-01-01');
  ok('the line names what is missing, asked for or ending soon; ended insurance has its own', O.paperLine(chips) === 'Sub paperwork to sort out. W-9: Requested, not back yet. Workers\' comp: Ends Jan 10, 2027. License: Expired Dec 1, 2026. Check with your insurance agent before they work.');
  h = O.bodyHtml(Object.assign({}, base, { lapsed: true, link: { state: 'on', expiresAt: at }, sheet: SHEET }));
  ok('ended insurance: the rule in words, no button to make a link', /Sub insurance has ended\. This sub can&#39;t work until a current certificate is on file\./.test(h) && !/data-sso-act="make"/.test(h) && /data-sso-act="off"/.test(h));
  h = O.bodyHtml(Object.assign({}, base, { lapsed: true, link: { state: 'on', expiresAt: at }, url: 'https://x.test/pro/job-sheet#T' }));
  ok('...it says the link is stopped, never that it is on, and there is nothing to copy', /This link is stopped while the sub&#39;s insurance has ended\./.test(h) && !/A link is on until|data-sso-act="copy"|job-sheet#T/.test(h));
  ok('nothing ever says the sub can be used', !/can still use/i.test(h + read('docs/pro/js/sub-signoff.js')));
  h = O.bodyHtml(Object.assign({}, base, { sheet: 'JOB SHEET <b>', access: true }));
  ok('the saved sheet, and the access note warning, come before the button', h.indexOf('JOB SHEET &lt;b&gt;') > 0 && h.indexOf('JOB SHEET') < h.indexOf('data-sso-act="make"') && /includes the saved access notes/.test(h) && h.indexOf('saved access notes') < h.indexOf('data-sso-act="make"'));
  ok('no promise that prices are out: it says what typed notes can hold', !/no prices/.test(h) && /can still include money amounts, homeowner contact details or gate codes/.test(h));
  h = O.bodyHtml(Object.assign({}, base, { otherJob: true, link: { state: 'on', expiresAt: at } }));
  ok('another job open: no way to make one, and a link that is on can be turned off', /for the job on the customer&#39;s card/.test(h) && !/data-sso-act="make"/.test(h) && /data-sso-act="off"/.test(h));
  h = O.bodyHtml(Object.assign({}, base, { noOrders: true }));
  ok('orders that did not load: says so, no link', /material orders did not load/.test(h) && !/data-sso-act="make"/.test(h));
  h = O.bodyHtml(Object.assign({}, base, { signed: { name: 'Sam', at, changed: null } }));
  ok('a sheet that cannot be compared is said, not passed over', /could not be compared with the one they read\. Check both before they start\./.test(h));
  ok('papers in order: no line', O.paperLine([{ rank: 0, label: 'W-9', text: 'On file' }]) === '');
  h = O.bodyHtml(Object.assign({}, base, { link: { state: 'on', expiresAt: at }, signed: { name: '<img>', at, changed: true }, url: 'https://x.test/pro/job-sheet#T' }));
  ok('confirmed by whom, sheet changed since, copy only, names escaped', /&lt;img&gt; confirmed they read the job sheet on Jan 12, 2027/.test(h) && /has changed since then/.test(h) && /data-sso-act="copy"/.test(h) && !/<img/.test(h));

  // The panel itself: production draws again after every change to the job, and it has to follow.
  {
    const els = {}, asks = []; let made = 0, text = SHEET, clicked = null, status = () => ({ link: null, signed: { name: 'Sam', at, changed: false } });
    const el = (id) => ({ id, set innerHTML(v) { this._h = v; }, get innerHTML() { return this._h || ''; }, hidden: false });
    els.productionPanel = Object.assign(el('productionPanel'), { parentNode: { insertBefore: (n) => { els[n.id] = n; } } });
    const lead = { subId: 's1', activeJobId: 'j1', accessNotes: '' }; let crew = { id: 's1', name: 'Sample Crew' };
    const win = { document: { getElementById: (id) => els[id] || null, createElement: () => el(''), addEventListener: (n, f) => { clicked = f; }, querySelector: () => null }, _userClaims: {}, _functions: {}, location: { origin: 'https://x.test' },
      NBDFlags: { enabled: (f) => f === 'subSignoff' }, NBDProduction: { _state: { leadId: 'lead-1', lead, orders: [] }, subById: (id) => (id ? crew : null), jobSheetText: async () => text } };
    win._httpsCallable = () => async (d) => { asks.push(d); if (d.action === 'create') { made++; return { data: { token: 'TOK', link: { state: 'on', expiresAt: at } } }; } return { data: status() }; };
    let now = at; class D extends Date { static now() { return now; } }
    vm.runInNewContext(read('docs/pro/js/sub-signoff.js'), { window: win, Date: D, URLSearchParams, console });
    const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((x) => setImmediate(x)); };
    const tap = async (act) => { clicked({ target: { closest: () => ({ getAttribute: () => act }) } }); await settle(); };
    const S = win.NBDSubSignoff; S.render(); await settle();
    ok('it asks once, and shows the saved sheet', asks.length === 1 && /Address: 12 Main St/.test(els.subSignoff.innerHTML));
    S.render(); await settle();
    ok('tapping about in Production does not ask again', asks.length === 1);
    text = SHEET + '\nColor: gray'; status = () => ({ link: null, signed: { name: 'Sam', at, changed: true } }); S.render(); await settle();
    ok('a sheet edited later is asked about at once, and the change warning shows', asks.length === 2 && asks[1].sheet === text && /has changed since then/.test(els.subSignoff.innerHTML));
    now += 6000; S.render(); await settle();
    ok('...and so is any redraw a few seconds on', asks.length === 3);
    crew = Object.assign({}, crew); status = () => ({ lapsed: true, link: null, signed: null }); S.render(); await settle();
    ok('the roster read again is asked about at once, and ended insurance takes the button away', asks.length === 4 && /insurance has ended/.test(els.subSignoff.innerHTML) && !/data-sso-act="make"/.test(els.subSignoff.innerHTML));
    crew = Object.assign({}, crew); status = () => ({ lapsed: false, link: null, signed: null }); S.render(); await settle();
    text += '\nGate: left'; await tap('make');
    ok('a sheet edited since it was shown is shown again, not sent', made === 0 && /Read it again, then make the link/.test(els.subSignoff.innerHTML) && /Gate: left/.test(els.subSignoff.innerHTML));
    await tap('make');
    ok('...and the next tap sends exactly that', made === 1 && asks[asks.length - 1].sheet === text && /job-sheet#TOK/.test(els.subSignoff.innerHTML));
    win._focusJobId = 'j2'; S.render(); await settle();
    ok('the second job open: the message, no button', /for the job on the customer&#39;s card/.test(els.subSignoff.innerHTML) && !/data-sso-act="make"/.test(els.subSignoff.innerHTML));
    win._focusJobId = null; win.location.search = '?id=lead-1&job=j2'; S.render(); await settle();
    ok('...also before the job list has loaded', !/data-sso-act="make"/.test(els.subSignoff.innerHTML));
    win.location.search = ''; win.NBDProduction._state.orders = Object.assign([], { failed: true }); now += 6000; S.render(); await settle();
    ok('orders that did not load are not compared', asks[asks.length - 1].sheet === '' && /did not load/.test(els.subSignoff.innerHTML));
    ok('Production says when they did not', /return Object\.assign\(\[\], \{ failed: true \}\)/.test(read('docs/pro/js/production.js')));
  }

  section('Off, and private papers');
  ok('the panel loads only with the switch on, never for a viewer', /canWrite\(\) && window\.NBDFlags\?\.enabled\('subSignoff'\)\) window\.ScriptLoader\.load\('\/pro\/js\/sub-signoff\.js/.test(read('docs/pro/js/production.js')));
  ok('no browser reads or writes a link record', /match \/sub_signoff_links\/\{tokenHash\} \{\s*allow read, write: if false;/.test(read('firestore.rules')));
  ok('a W-9 photo is not drawn in the list: it opens only on a tap', !/thumbsHtml|hydrate/.test(read('docs/pro/js/sub-paperwork.js')));
  done();
})().catch((e) => { console.error(e); process.exit(1); });

/**
 * tests/crew-login-page-2026-12-29.test.js
 *
 * Crew login, the screens (plan item 4.3a): docs/pro/js/pages/crew.js run for real on a small stand-in for the page, the
 * office panel (docs/pro/js/crew-logins.js), and the ways in: sign-in sends a crew login to its page, the CRM refuses one.
 * Zero deps. The server half: tests/crew-login-2026-12-29.test.js. Run: node tests/crew-login-page-2026-12-29.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail ? ' : ' + detail : '')); }
}
const tick = () => new Promise((r) => setTimeout(r, 5));

const SRC = read('docs/pro/js/pages/crew.js'), HTML = read('docs/pro/crew.html');
const body = SRC.replace(/^export /gm, '').replace(/\bimport\(/g, '__import(');
const pure = new Function(body.replace("if (typeof document !== 'undefined') start();", '') + '\nreturn { dayWords, whenWords, afterPhoto, countWords, JOIN };')();

// ── a page: every id in crew.html, and the few DOM moves crew.js makes ──
function makePage(s) {
  const calls = [];
  const node = (tag) => {
    const n = { tag, children: [], on: {}, hidden: false, className: '', value: '', _t: '', focus() {}, setAttribute() {},
      append(...k) { n.children.push(...k); }, replaceChildren(...k) { n.children = k; n._t = ''; },
      addEventListener(t, f) { n.on[t] = f; }, click: async () => { if (n.on.click) await n.on.click({ target: n }); await tick(); await tick(); },
      getContext: () => ({ drawImage() {} }), toDataURL: () => 'data:image/jpeg;base64,AAAA' };
    Object.defineProperty(n, 'textContent', { get: () => n._t + n.children.map((c) => (typeof c === 'string' ? c : c.textContent)).join(' '), set: (v) => { n._t = String(v); n.children = []; } });
    return n;
  };
  const ids = {};
  (HTML.match(/id="([^"]+)"/g) || []).forEach((m) => { const id = m.slice(4, -1); ids[id] = node('div'); });
  ['crewAdd', 'crewPhotos', 'crewRetry', 'crewFoot'].forEach((k) => { ids[k].hidden = true; });
  const win = { on: {}, addEventListener: (t, f) => { win.on[t] = f; }, open: () => { const w = { location: { replace: (u) => { w.url = u; } }, close() { w.closed = true; } }; win.opened = w; return w; } };
  const loc = { _h: '', replace: (u) => { loc.went = u; }, reload() {}, get hash() { return loc._h; }, set hash(v) { loc._h = v && v !== '#' ? v : ''; setTimeout(() => win.on.hashchange && win.on.hashchange(), 0); } };
  loc._h = s.hash || '';
  const user = s.user === null ? null : { email: 'mike@example.com', getIdTokenResult: async () => ({ claims: s.claims }), getIdToken: async (f) => { if (f) s.claims = { role: 'crew' }; }, reload: async () => { calls.push('reload'); } };
  const mods = {
    'firebase-app.js': { initializeApp: () => ({}) }, 'firebase-app-check.js': { initializeAppCheck() {}, ReCaptchaEnterpriseProvider: class {} },
    'firebase-auth.js': { getAuth: () => ({ authStateReady: async () => {}, currentUser: user }), signOut: async () => { calls.push('signOut'); }, sendEmailVerification: async () => { calls.push('verify'); } },
    'firebase-functions.js': { getFunctions: () => ({}), httpsCallable: (f, name) => async (d) => { calls.push(name + ':' + (d.action || d.phase)); const r = await s.answer(name, d); if (r instanceof Error) throw r; return { data: r }; } },
    'nbd-emulator-connect.js': { emulatorAppCheckIfLocal: async () => true, connectEmulatorsIfLocal: async () => {} },
  };
  class Image { set src(v) { setTimeout(() => (s.unreadable ? this.onerror() : this.onload()), 0); } get naturalWidth() { return 4000; } get naturalHeight() { return 3000; } }
  const run = new Function('document', 'window', 'location', '__import', 'Image', 'URL', 'crypto', 'setTimeout', body);
  run({ getElementById: (i) => ids[i], createElement: node, querySelector: () => ({ value: 'after' }) }, win, loc, async (p) => mods[p.split('/').pop()], Image,
    { createObjectURL: () => 'blob:x', revokeObjectURL() {} }, require('crypto').webcrypto, (f, ms) => setTimeout(f, ms > 1000 ? 1 : ms));
  const find = (text, at) => { const walk = (n) => (typeof n === 'string' ? null : (n.on.click || n.href) && n.textContent.includes(text) ? n : n.children.map(walk).find(Boolean)); return walk(at || { on: {}, children: [ids.crewActs, ids.crewBody, ids.crewGrid], textContent: '' }); };
  return { ids, calls, loc, win, find, text: () => ['crewCompany', 'crewTitle', 'crewMsg', 'crewActs', 'crewBody', 'crewGrid', 'crewMore', 'crewCount'].map((i) => ids[i].textContent).join(' | ') };
}
const err = (code, message) => Object.assign(new Error(message || code), { code: 'functions/' + code });
const settle = async () => { for (let i = 0; i < 12; i++) await tick(); };
const JOB = { key: 'lead-1__j1', customer: 'Pat S.', address: '12 Main St, Springfield', start: '2026-12-30', end: '2026-12-31', time: '7:30 am', week: '' };
const FULL = { job: Object.assign({}, JOB, { sheet: 'Work:\n- Tear off', access: 'Side gate', materials: [{ name: 'Drip edge', qty: 10, unit: 'EA' }], delivery: '2026-12-29' }), photos: [{ id: 'p1', thumb: 'https://x/1', phase: 'Before', mine: false }], more: 0 };
const answers = (over) => (name, d) => { const k = name === 'crewPhotoAdd' ? 'add' : d.action; if (over && k in over) return typeof over[k] === 'function' ? over[k](d) : over[k]; return { join: { joined: true }, jobs: { name: 'Mike', company: 'Test Roofing Co', jobs: [JOB] }, job: FULL, photo: { url: 'https://signed.example/full' }, add: { ok: true } }[k]; };

(async () => {
  console.log('A. the words');
  ok('days', pure.dayWords('2026-12-30') === 'Wed, Dec 30' && pure.dayWords('') === '' && pure.dayWords('x') === '');
  ok('when', pure.whenWords(JOB) === 'Wed, Dec 30 to Thu, Dec 31, 7:30 am' && /week of Mon, Jan 4/.test(pure.whenWords({ week: '2027-01-04' })) && pure.whenWords({}) === 'No day set yet');
  ok('a photo that did not go: retry the signal, never a refusal', pure.afterPhoto('', 1) === 'sent' && pure.afterPhoto('functions/unavailable', 1) === 'again' && pure.afterPhoto('functions/internal', 3) === 'failed' && pure.afterPhoto('functions/invalid-argument', 1) === 'bad' && ['not-found', 'permission-denied', 'failed-precondition'].every((c) => pure.afterPhoto('functions/' + c, 1) === 'stop'));
  ok('every answer to joining has words', Object.keys(pure.JOIN).sort().join() === 'no_invite,off,other_account,two_invites,verify_email' && ['no_invite', 'two_invites', 'verify_email', 'off', 'other_account'].every((r) => read('functions/crew-login.js').includes("reason: '" + r + "'")));

  console.log('B. the page');
  let p = makePage({ user: null, claims: {}, answer: answers() }); await settle();
  ok('signed out: the way in, and nothing asked of the server', p.calls.length === 0 && p.find('Sign in').href === '/pro/login?redirect=crew' && p.find('I was invited').href === '/pro/register?invite=crew');
  p = makePage({ claims: { role: 'crew' }, answer: answers() }); await settle();
  ok('a crew login sees its jobs', p.calls.join() === 'crewPortal:jobs' && /Test Roofing Co/.test(p.text()) && /12 Main St/.test(p.text()) && /Pat S\./.test(p.text()));
  await p.find('12 Main St').click(); await settle();
  ok('and opens one: the sheet, the materials, the photos', p.loc.hash === '#job=lead-1__j1' && /Tear off/.test(p.text()) && /10 EA, Drip edge/.test(p.text()) && /Side gate/.test(p.text()) && !p.ids.crewAdd.hidden && p.ids.crewGrid.children.length === 1);
  await p.ids.crewGrid.children[0].children[0].click(); await settle();
  ok('a photo opens from a fresh short link', p.win.opened.url === 'https://signed.example/full' && p.win.opened.opener === null);
  await p.find('Back to my jobs').click(); await settle();
  ok('back to the list', p.loc.hash === '' && p.ids.crewAdd.hidden && /My jobs/.test(p.text()));
  p = makePage({ claims: { role: 'crew' }, answer: answers({ jobs: { company: 'Co', jobs: [] } }) }); await settle();
  ok('no jobs says so', /not on any job right now/.test(p.text()));
  p = makePage({ claims: {}, answer: answers() }); await settle();
  ok('someone invited joins, gets a new token, and sees their jobs', p.calls.join() === 'crewPortal:join,crewPortal:jobs');
  p = makePage({ claims: {}, answer: answers({ join: { joined: false, reason: 'verify_email' } }) }); await settle();
  ok('an email not confirmed yet: told, and can ask again', /Confirm your email first/.test(p.text()) && !!p.find('Send the email again'));
  await p.find('Send the email again').click(); await p.find('I confirmed it').click(); await settle();
  ok('both buttons work', p.calls.includes('verify') && p.calls.includes('reload'));
  p = makePage({ claims: { role: 'sales_rep', companyId: 'co-1' }, answer: answers({ join: { joined: false, reason: 'no_invite' } }) }); await settle();
  ok('a team member who lands here is shown the dashboard', p.find('Go to the dashboard').href === '/pro/dashboard.html');
  p = makePage({ claims: { role: 'crew' }, answer: answers({ jobs: err('failed-precondition', 'Crew logins are switched off. Ask the office.') }) }); await settle();
  ok('switched off: the server\'s words, no jobs', /switched off/.test(p.text()) && p.ids.crewBody.children.length === 0);
  p = makePage({ claims: { role: 'crew' }, answer: answers({ jobs: err('permission-denied', 'off'), join: { joined: false, reason: 'no_invite' } }) }); await settle();
  ok('removed: one try to join, then told', p.calls.join() === 'crewPortal:jobs,crewPortal:join' && /No crew invite/.test(p.text()));
  p = makePage({ claims: { role: 'crew' }, hash: '#job=gone', answer: answers({ job: err('not-found', 'This job is not open to you. Ask the office.') }) }); await settle();
  ok('a job they are off: told, with a way back', /not open to you/.test(p.text()) && !!p.find('Back to my jobs') && p.ids.crewAdd.hidden);

  console.log('C. photos');
  const pick = async (page, n) => { page.ids.crewFiles.on.change({ target: { files: Array.from({ length: n }, () => ({})), value: 'x' } }); await settle(); await settle(); };
  const ids = [];
  p = makePage({ claims: { role: 'crew' }, hash: '#job=lead-1__j1', answer: answers({ add: (d) => { ids.push(d); return { ok: true }; } }) }); await settle();
  await pick(p, 2);
  ok('two photos, one at a time, each with its own id, on this job', ids.length === 2 && ids[0].uploadId !== ids[1].uploadId && ids.every((d) => /^[a-f0-9]{32}$/.test(d.uploadId) && d.key === 'lead-1__j1' && d.phase === 'after') && /2 photos sent/.test(p.ids.crewCount.textContent), p.ids.crewCount.textContent);
  const tried = [];
  p = makePage({ claims: { role: 'crew' }, hash: '#job=lead-1__j1', answer: answers({ add: (d) => { tried.push(d.uploadId); return tried.length < 3 ? err('unavailable') : { ok: true }; } }) }); await settle();
  await pick(p, 1); await settle();
  ok('a lost signal is tried again with the same id', tried.length === 3 && new Set(tried).size === 1 && /1 photo sent/.test(p.ids.crewCount.textContent), p.ids.crewCount.textContent);
  let n = 0;
  p = makePage({ claims: { role: 'crew' }, hash: '#job=lead-1__j1', answer: answers({ add: () => { n++; return err('not-found', 'This job is not open to you. Ask the office.'); } }) }); await settle();
  await pick(p, 3);
  ok('taken off the job: it stops at the first and says so', n === 1 && /not open to you/.test(p.ids.crewMsg.textContent) && /3 photos did not send/.test(p.ids.crewCount.textContent) && !p.ids.crewRetry.hidden, p.text());
  const keys = [];
  p = makePage({ claims: { role: 'crew' }, hash: '#job=lead-1__j1', answer: answers({ add: async (d) => { keys.push(d.key); if (keys.length === 1) { p.loc.hash = '#job=lead-2__j1'; await settle(); await pick(p, 1); } return { ok: true }; } }) }); await settle();
  await pick(p, 2); for (let i = 0; i < 6; i++) await settle();
  ok('opening another job stops nothing, and each photo goes to the job it was taken on', keys.join() === 'lead-1__j1,lead-1__j1,lead-2__j1' && /^1 photo sent/.test(p.ids.crewCount.textContent), keys.join() + ' ' + p.ids.crewCount.textContent);
  p = makePage({ claims: { role: 'crew' }, hash: '#job=lead-1__j1', unreadable: true, answer: answers() }); await settle();
  await pick(p, 1);
  ok('a file that is not a photo never goes', !p.calls.some((c) => /crewPhotoAdd/.test(c)) && /could not be read/.test(p.ids.crewCount.textContent));

  console.log('D. the office panel');
  const O = require('../docs/pro/js/crew-logins.js');
  const h = O.bodyHtml({ logins: [{ id: 'a'.repeat(32), name: '<img src=x>', email: 'a@example.com', phone: '', status: 'invited' }, { id: 'b', name: 'Sam', email: 'b@example.com', phone: '513-555-0100', status: 'active' }, { id: 'c', name: 'Old', email: 'c@example.com', status: 'expired' }], onJob: ['b'], name: '"x', email: '', phone: '' });
  ok('names are escaped', !h.includes('<img src=x>') && h.includes('&lt;img src=x&gt;') && h.includes('value="&quot;x"'));
  ok('ticked = can open this job', /data-crl-job="b" checked/.test(h) && !/data-crl-job="c" checked/.test(h));
  ok('copy for one waiting, invite again for one that ran out, remove for all', (h.match(/data-crl-act="copy"/g) || []).length === 1 && (h.match(/data-crl-act="again"/g) || []).length === 1 && (h.match(/data-crl-act="remove"/g) || []).length === 3);
  ok('no style attribute, no inline handler', !/ style=| on[a-z]+=/.test(h));
  ok('for the owner and admins only', O.mayManage({ role: 'admin' }, 'u') && O.mayManage({ role: 'company_admin', companyId: 'c' }, 'u') && O.mayManage({}, 'u') && O.mayManage({ companyId: 'u' }, 'u') && [{ role: 'manager' }, { role: 'sales_rep' }, { role: 'viewer' }, { role: 'crew' }, { companyId: 'c' }].every((c) => !O.mayManage(c, 'u')));
  ok('the invite names the page and the email', O.inviteText('https://example.com', { email: 'a@example.com' }).includes('https://example.com/pro/crew') && O.inviteText('https://example.com', { email: 'a@example.com' }).includes('a@example.com'));
  ok('loaded only with the flag on', /enabled\('crewLogin'\)\) window\.ScriptLoader\.load\('\/pro\/js\/crew-logins\.js/.test(read('docs/pro/js/production.js')));

  console.log('E. the ways in');
  const login = read('docs/pro/js/pages/login.js'), auth = read('docs/pro/js/nbd-auth.js'), reg = read('docs/pro/js/pages/register.js');
  ok('sign-in sends a crew login to its page', /claims\.role === 'crew'/.test(login) && /\(await isCrewLogin\(\)\) \? '\/pro\/crew' : POST_LOGIN_DEST/.test(login));
  const gate = auth.indexOf("if (_claims.role === 'crew')");
  ok('the CRM refuses one before it shows or reads anything', gate > 0 && gate < auth.indexOf('_showPage();', gate) && gate < auth.indexOf("getDoc(doc(_db, 'users', user.uid))") && /window\.location\.replace\('\/pro\/crew'\); return;/.test(auth.slice(gate, gate + 90)));
  ok('someone invited makes a login without starting a company', /crewInvite = q\.get\('invite'\) === 'crew'/.test(reg) && /inviteIntent = q\.get\('invite'\) === '1' \|\| crewInvite/.test(reg)
    && /if \(crewInvite\) \{ markSignedIn\(\); window\.location\.replace\('\/pro\/crew'\); return; \}/.test(reg) && /if \(crewInvite\) dest = '\/pro\/crew';/.test(reg));
  const w = {}; new Function('window', read('docs/pro/js/login-return.js'))(w);
  ok('the login page knows the way back, by name only', w.NBDLoginReturn.dest('?redirect=crew') === '/pro/crew' && w.NBDLoginReturn.dest('?redirect=/pro/crew') === null);
  ok('the page has no inline script or handler, and is not indexed', !/<script(?![^>]*\bsrc=)/.test(HTML) && !/ on[a-z]+="| style="/.test(HTML) && /name="robots" content="noindex/.test(HTML));
  ok('the page opens no database and no file store', !/firebase-firestore|firebase-storage/.test(SRC + HTML));

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

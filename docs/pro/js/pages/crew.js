/**
 * crew.js: the page a crew login opens (docs/pro/crew.html, plan item 4.3a, 2026-12-29).
 *
 * It holds no Firestore and no Storage: everything on it comes from two callables (functions/crew-login.js), which hand
 * over the jobs this login is on and the fields a crew needs. Being on this page grants nothing; the server decides on
 * every call. Someone invited signs in or makes a login on the normal pages, comes back here, and joins.
 * The words and the retry rule at the top are pure: tests/crew-login-page-2026-12-29.test.js.
 */
// ── pure ────────────────────────────────────────────────────────────────
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function dayWords(ymd) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd || '');
  return m ? DAYS[new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).getUTCDay()] + ', ' + MONTHS[+m[2] - 1] + ' ' + (+m[3]) : '';
}
export function whenWords(j) {
  if (j.start) return dayWords(j.start) + (j.end && j.end !== j.start ? ' to ' + dayWords(j.end) : '') + (j.time ? ', ' + j.time : '');
  return j.week ? 'The week of ' + dayWords(j.week) + '. The exact day is not set.' : 'No day set yet';
}
/** What to do after one try at a photo. → 'sent' | 'again' (wait, then retry by itself) | 'failed' (their tap retries) | 'bad' (never will) | 'stop' */
export function afterPhoto(code, tries) {
  const c = String(code || '').replace('functions/', '');
  if (!c) return 'sent';
  if (c === 'invalid-argument') return 'bad';
  if (['not-found', 'permission-denied', 'failed-precondition', 'unauthenticated'].includes(c)) return 'stop';
  return tries < 3 ? 'again' : 'failed';
}
export function countWords(rows) {
  const n = (st) => rows.filter((r) => r.st === st).length, many = (x) => x + (x === 1 ? ' photo' : ' photos');
  if (!rows.length) return '';
  const open = n('wait') + n('sending'), bad = n('bad') ? ' ' + many(n('bad')) + ' could not be read.' : '';
  if (open) return 'Sending: ' + n('sent') + ' of ' + rows.length + ' done. Keep this page open.';
  if (n('failed')) return many(n('failed')) + ' did not send. Check your signal, then tap Try again.' + bad;
  return (n('sent') ? many(n('sent')) + ' sent.' : '') + bad;
}
export const JOIN = {
  no_invite: 'No crew invite was found for this email. Ask the office to invite this email, or sign in with the one they used.',
  verify_email: 'Confirm your email first. Open the message we sent you, tap the link in it, then come back and tap "I confirmed it".',
  two_invites: 'More than one company invited this email. Ask the office you work for to use another email.',
  other_account: 'This email already has another kind of account here. Ask the office to invite a different email.',
  off: 'Crew logins are switched off. Ask the office.',
};

// ── the page ────────────────────────────────────────────────────────────
if (typeof document !== 'undefined') start();

async function start() {
  const V = '/assets/vendor/firebase/10.12.2/';
  const [{ initializeApp }, AC, A, F, E] = await Promise.all([import(V + 'firebase-app.js'), import(V + 'firebase-app-check.js'), import(V + 'firebase-auth.js'), import(V + 'firebase-functions.js'), import('../nbd-emulator-connect.js')]);
  // The same project as nbd-auth.js; the key names the project, it is not a secret.
  const app = initializeApp({
    apiKey: 'AIzaSyDTrotINzl2YjdGbH25BpC-FPv8i_fXNvg', authDomain: 'nobigdeal-pro.firebaseapp.com', projectId: 'nobigdeal-pro',
    storageBucket: 'nobigdeal-pro.firebasestorage.app', messagingSenderId: '717435841570', appId: '1:717435841570:web:c2338e11052c96fde02e7b',
  });
  try {
    const { initializeAppCheck, ReCaptchaEnterpriseProvider } = AC;
    if (!(await E.emulatorAppCheckIfLocal(app)) && window.__NBD_APP_CHECK_KEY) initializeAppCheck(app, { provider: new ReCaptchaEnterpriseProvider(window.__NBD_APP_CHECK_KEY), isTokenAutoRefreshEnabled: true });
  } catch (_) { /* the callables say so if it is missing */ }
  const auth = A.getAuth(app), fns = F.getFunctions(app);
  await E.connectEmulatorsIfLocal({ auth, functions: fns });
  const call = (name, data) => F.httpsCallable(fns, name)(data).then((r) => r.data || {});

  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
  const say = (t) => { $('crewMsg').textContent = t || ''; };
  const S = { key: null, rows: [], working: false, turn: 0 };
  const why = (e) => (/not-found|permission-denied|failed-precondition|resource-exhausted|unavailable/.test(String(e && e.code)) && e.message ? e.message : 'That did not load. Check your signal and try again.');

  function acts(list) {
    $('crewActs').replaceChildren(...list.map(([text, what, main]) => {
      const n = el(typeof what === 'string' ? 'a' : 'button', 'crew-btn' + (main ? ' crew-main' : ''), text);
      if (typeof what === 'string') n.href = what; else { n.type = 'button'; n.addEventListener('click', what); }
      return n;
    }));
  }
  function clear(title) {
    $('crewTitle').textContent = title; $('crewBody').replaceChildren(); acts([]); say('');
    $('crewAdd').hidden = $('crewPhotos').hidden = true;
  }
  const out = async () => { await A.signOut(auth); location.replace('/pro/crew'); };

  // ── who ───────────────────────────────────────────────────────────────
  async function enter() {
    await auth.authStateReady();
    const user = auth.currentUser;
    if (!user) {
      clear('My jobs'); say('Sign in to see the jobs you are on.');
      acts([['Sign in', '/pro/login?redirect=crew', true], ['I was invited: make my login', '/pro/register?invite=crew']]);
      return;
    }
    $('crewWho').textContent = 'Signed in as ' + (user.email || ''); $('crewFoot').hidden = false;
    const { claims } = await user.getIdTokenResult();
    if (claims.role === 'crew') {
      try { await route(true); return; } catch (e) { if (!/permission-denied/.test(String(e && e.code))) { failed(e); return; } }
    }
    await join(user, claims);
  }
  async function join(user, claims) {
    let r;
    try { r = await call('crewPortal', { action: 'join' }); } catch (e) { stuck(e, enter); return; }
    if (r.joined) { await user.getIdToken(true); try { await route(true); } catch (e) { failed(e); } return; }
    clear('My jobs'); say(JOIN[r.reason] || JOIN.no_invite);
    const list = [];
    if (r.reason === 'verify_email') {
      list.push(['I confirmed it', async () => { say('Checking…'); await user.reload(); enter(); }, true]);
      list.push(['Send the email again', async () => { try { await A.sendEmailVerification(user); say('Sent. Open it, tap the link, then come back here.'); } catch (_) { say('It could not be sent just now. Wait a minute and try again.'); } }]);
    }
    if (claims.companyId || (claims.role && claims.role !== 'crew')) list.push(['Go to the dashboard', '/pro/dashboard.html', true]);
    acts(list.concat([['Use another email', out]]));
  }
  /** A list or a job that would not load: say why, with a way on. */
  function failed(e) { clear(keyNow() ? 'Job' : 'My jobs'); say(why(e)); acts([['Try again', go, true]].concat(keyNow() ? [['Back to my jobs', () => { location.hash = ''; }]] : [])); }
  function go() { route(false).catch(failed); }
  function stuck(e, again) { clear('My jobs'); say(why(e)); acts([['Try again', again, true]]); }

  // ── the list and a job. The job is in the address after the #, so Back works. ──
  const keyNow = () => { const m = /^#job=(.+)$/.exec(location.hash); try { return m ? decodeURIComponent(m[1]) : null; } catch (_) { return null; } };
  async function route(first) {
    const turn = ++S.turn, key = keyNow();
    S.key = key;
    if (!first) { clear(key ? 'Job' : 'My jobs'); say('Loading…'); }
    const r = await call('crewPortal', key ? { action: 'job', key } : { action: 'jobs' });
    if (turn !== S.turn) return;
    if (key) showJob(r); else showJobs(r);
    if (!first) $('crewTitle').focus();
  }
  function showJobs(r) {
    clear('My jobs');
    $('crewCompany').textContent = r.company || '';
    if (!r.jobs.length) { say('You are not on any job right now. The office adds you to each one.'); return; }
    const ul = el('ul', 'crew-list');
    r.jobs.forEach((j) => {
      const b = el('button', 'crew-job'), li = el('li');
      b.type = 'button';
      b.append(el('strong', '', j.address || 'No address yet'), el('span', '', j.customer), el('span', '', whenWords(j)));
      b.addEventListener('click', () => { location.hash = '#job=' + encodeURIComponent(j.key); });
      li.append(b); ul.append(li);
    });
    $('crewBody').append(ul);
  }
  function showJob({ job, photos, more }) {
    clear(job.address || 'Job');
    acts([['Back to my jobs', () => { location.hash = ''; }]]);
    const body = $('crewBody'), dl = el('dl', 'crew-facts');
    const fact = (k, v) => { if (v) { const dd = el('dd'); dd.append(v); dl.append(el('dt', '', k), dd); } };
    if (job.address) { const a = el('a', '', 'Open the map'); a.href = 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(job.address); a.target = '_blank'; a.rel = 'noopener noreferrer'; fact('Address', a); }
    fact('Customer', job.customer); fact('When', whenWords(job)); fact('Delivery', dayWords(job.delivery)); fact('Access', job.access);
    body.append(dl, el('h2', '', 'Crew sheet'), job.sheet ? el('div', 'crew-sheet', job.sheet) : el('p', 'crew-note', 'The office has not saved a crew sheet for this job yet.'));
    if (job.materials.length) {
      const ul = el('ul', 'crew-mats');
      job.materials.forEach((m) => ul.append(el('li', '', (m.qty ? m.qty + ' ' : '') + (m.unit ? m.unit + ', ' : '') + m.name)));
      body.append(el('h2', '', 'Materials'), ul);
    }
    $('crewAdd').hidden = false; $('crewPhotos').hidden = false;
    $('crewGrid').replaceChildren(...photos.map(picture));
    $('crewMore').textContent = more ? 'And ' + more + ' older.' : (photos.length ? '' : 'No photos on this job yet.');
    counted();
  }
  function picture(p) {
    const li = el('li'), b = el('button', 'crew-pic'), img = el('img');
    b.type = 'button'; img.src = p.thumb; img.loading = 'lazy'; img.alt = (p.phase || 'Job') + ' photo';
    b.append(img);
    b.addEventListener('click', async () => {
      const w = window.open('about:blank', '_blank');          // in the tap, or the phone blocks it
      try { const r = await call('crewPortal', { action: 'photo', key: S.key, photoId: p.id }); if (w) { w.opener = null; w.location.replace(r.url); } } catch (e) { if (w) w.close(); say(why(e)); }
    });
    li.append(b, el('span', '', [p.phase, p.mine ? 'yours' : ''].filter(Boolean).join(', ')));
    return li;
  }

  // ── photos: one at a time, made smaller here, tried again by itself. One id for good, so a retry never adds it twice.
  // One line for every job: opening another job does not stop the ones still going. Each knows its own job. ──
  const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
  function shrink(file) {
    return new Promise((done, fail) => {
      const url = URL.createObjectURL(file), img = new Image();
      const end = (f, v) => { URL.revokeObjectURL(url); f(v); };
      img.onload = () => {
        try {
          const k = Math.min(1, 2560 / Math.max(img.naturalWidth, img.naturalHeight)), c = el('canvas');
          c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);   // drawing it drops the phone's location data here
          end(done, c.toDataURL('image/jpeg', 0.85));
        } catch (e) { end(fail, e); }
      };
      img.onerror = () => end(fail, new Error('unreadable'));
      img.src = url;
    });
  }
  function counted() {
    const mine = S.rows.filter((r) => r.key === S.key);
    $('crewCount').textContent = countWords(mine);
    $('crewRetry').hidden = !mine.some((r) => r.st === 'failed') || mine.some((r) => r.st === 'wait' || r.st === 'sending');
  }
  async function send(row) {
    row.st = 'sending'; counted();
    let dataUrl;
    try { dataUrl = await shrink(row.file); } catch (_) { row.st = 'bad'; row.file = null; return true; }
    for (let tries = 1; ; tries++) {
      let err = null;
      try { await call('crewPhotoAdd', { key: row.key, uploadId: row.id, phase: row.phase, dataUrl }); } catch (e) { err = e || {}; }
      const next = afterPhoto(err ? err.code || 'unknown' : '', tries);
      if (next === 'again') { await new Promise((r) => setTimeout(r, /resource-exhausted/.test(err.code) ? 20000 : 2000 * tries * tries)); continue; }
      row.st = next === 'stop' ? 'failed' : next;
      if (next === 'sent' || next === 'bad') row.file = null;
      if (row.key === S.key && (next === 'stop' || /resource-exhausted/.test(String(err && err.code)))) say(why(err));
      return next !== 'stop';
    }
  }
  async function work() {
    if (S.working) return;
    S.working = true;
    const sent = new Set();
    let row;
    while ((row = S.rows.find((r) => r.st === 'wait'))) {
      const at = row.key;
      if (!(await send(row))) S.rows.filter((r) => r.st === 'wait' && r.key === at).forEach((r) => { r.st = 'failed'; });
      if (row.st === 'sent') sent.add(at);
      counted();
    }
    S.working = false;
    const key = S.key;
    if (sent.has(key)) { try { const r = await call('crewPortal', { action: 'job', key }); if (key === S.key) { $('crewGrid').replaceChildren(...r.photos.map(picture)); $('crewMore').textContent = r.more ? 'And ' + r.more + ' older.' : ''; } } catch (_) { /* they are in; the list catches up next time */ } }
  }
  function add(input) {
    const phase = (document.querySelector('input[name="crewPhase"]:checked') || {}).value || 'during';
    Array.from(input.files || []).forEach((file) => S.rows.push({ id: newId(), key: S.key, file, phase, st: 'wait' }));
    input.value = '';
    counted(); work();
  }
  ['crewCamera', 'crewFiles'].forEach((id) => $(id).addEventListener('change', (ev) => add(ev.target)));
  $('crewRetry').addEventListener('click', () => { S.rows.filter((r) => r.st === 'failed' && r.key === S.key).forEach((r) => { r.st = 'wait'; }); say(''); work(); });
  $('crewOut').addEventListener('click', out);
  window.addEventListener('beforeunload', (ev) => { if (S.working) { ev.preventDefault(); ev.returnValue = ''; } });
  window.addEventListener('hashchange', () => { if (keyNow() !== S.key) go(); });
  enter().catch((e) => stuck(e, () => location.reload()));
}

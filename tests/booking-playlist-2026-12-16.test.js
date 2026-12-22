/**
 * booking-playlist-2026-12-16.test.js — post-booking videos (Joe, 2026-12-16).
 *
 * An optional unlisted YouTube playlist link (companyProfile.bookingPlaylistUrl,
 * per tenant) that the appointment confirmation drafts carry as one extra line.
 * Draft only; a person presses Send.
 *
 *   A. unset -> no link: the schedule confirmation and crew date drafts read
 *      exactly as they did before the field existed;
 *   B. valid -> link present: one line, the canonical link, on both drafts and
 *      on no other draft kind; another tenant's link never shows;
 *   C. invalid -> rejected: the server reads it as unset (no line) and the
 *      Settings field refuses to save it; the two validators agree on every case;
 *   D. nothing sends: the server only ever returns a 'draft' doc, and the
 *      Settings panel's Save writes the one profile field and calls nothing else.
 *
 * Run: node tests/booking-playlist-2026-12-16.test.js   (zero deps)
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');

let passed = 0, failed = 0; const fails = [];
function ok(name, cond, extra) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (extra ? '\n      ' + extra : '')); }
}

const DL = require(path.join(ROOT, 'functions/doc-drafts-logic.js'));
const UI = require(path.join(ROOT, 'docs/pro/js/booking-playlist-settings.js'));

const VALID_PL = 'https://www.youtube.com/playlist?list=PLx0sYbCqOb8TBPRdmBHs5Iftvv9TPboYG';
const profileOf = (name, phone, extra) => Object.assign({ brand: { displayName: name, contact: { phone, email: 'o@x.test' } } }, extra || {});
const leadOf = (o) => Object.assign({ userId: 'u1', companyId: 'u1', stage: 'contract_signed', firstName: 'Pat', email: 'pat@x.test', jobType: 'cash', scheduledDate: '2026-12-21', scheduledStart: '08:00' }, o || {});
const decideFor = (profile, event, kind) => DL.decide({ leadId: 'lead1', event, kind, lead: leadOf(), profile, tenantKey: 'u1', jobId: 'job1', nowMs: Date.parse('2026-12-16T15:00:00Z') });
const APPT = [['contract_signed', 'schedule_confirm'], ['scheduled', 'crew_reminder']];

console.log('\nA. unset -> no link');
{
  const plain = profileOf('Oaks Roofing', '(555) 010-0101');
  for (const unset of [undefined, '', '   ', null]) {
    const withField = profileOf('Oaks Roofing', '(555) 010-0101', unset === undefined ? {} : { bookingPlaylistUrl: unset });
    for (const [ev, kind] of APPT) {
      const a = decideFor(plain, ev, kind), b = decideFor(withField, ev, kind);
      ok(kind + ' with playlist ' + JSON.stringify(unset) + ' is byte-identical to no field', a.action === 'create' && a.doc.body === b.doc.body && a.doc.subject === b.doc.subject);
      ok(kind + ' with playlist ' + JSON.stringify(unset) + ' has no video line or YouTube link', !/videos on what to expect|youtu/i.test(b.doc.body));
    }
  }
  ok('brandOf: no playlist -> playlistUrl is empty', DL.brandOf(plain, 'u1').playlistUrl === '');
  ok('playlistLine(\'\') adds nothing', DL.playlistLine('') === '');
}

console.log('\nB. valid -> link present');
{
  const CASES = [
    [VALID_PL, VALID_PL],
    ['https://youtube.com/playlist?list=PLx0sYbCqOb8TBPRdmBHs5Iftvv9TPboYG', VALID_PL],
    ['https://m.youtube.com/playlist?list=PLx0sYbCqOb8TBPRdmBHs5Iftvv9TPboYG&si=abc123', VALID_PL],
    ['  ' + VALID_PL + '#top  ', VALID_PL],
    ['https://youtu.be/dQw4w9WgXcQ?list=PLx0sYbCqOb8TBPRdmBHs5Iftvv9TPboYG&si=x9', 'https://youtu.be/dQw4w9WgXcQ?list=PLx0sYbCqOb8TBPRdmBHs5Iftvv9TPboYG'],
  ];
  for (const [input, canon] of CASES) {
    ok('server accepts ' + input.trim() + ' as ' + canon, DL.playlistUrl(input) === canon, DL.playlistUrl(input));
    const r = UI.saveFields(input);
    ok('Settings saves ' + input.trim() + ' as the canonical link', r.ok === true && r.fields.bookingPlaylistUrl === canon, JSON.stringify(r));
  }
  const oaks = profileOf('Oaks Roofing', '(555) 010-0101', { bookingPlaylistUrl: VALID_PL });
  for (const [ev, kind] of APPT) {
    const d = decideFor(oaks, ev, kind);
    const body = d.doc.body;
    const hits = body.split(VALID_PL).length - 1;
    ok(kind + ' carries the playlist link exactly once', d.action === 'create' && hits === 1, body);
    ok(kind + ' puts it on its own line before the sign-off', body.indexOf('Here are a few short videos on what to expect: ' + VALID_PL + '\n\n— Oaks Roofing') !== -1, body);
    const plainBody = decideFor(profileOf('Oaks Roofing', '(555) 010-0101'), ev, kind).doc.body;
    ok(kind + ' differs from the plain draft by that one line only', body.replace('Here are a few short videos on what to expect: ' + VALID_PL + '\n\n', '') === plainBody);
    ok(kind + ' is still a draft with no placeholder added', d.doc.status === 'draft' && DL.placeholdersIn(body).length === DL.placeholdersIn(plainBody).length);
  }
  const others = [['installed', 'warranty'], ['installed', 'thank_you'], ['paid_in_full', 'paid_receipt']];
  for (const [ev, kind] of others) {
    const d = decideFor(oaks, ev, kind);
    ok(kind + ' (not an appointment confirmation) never carries the link', d.action === 'create' && d.doc.body.indexOf('youtu') === -1);
  }
  const otherTenant = decideFor(profileOf('Another Co', '(555) 010-0202'), 'contract_signed', 'schedule_confirm');
  ok('a tenant without a link never gets another tenant\'s link', otherTenant.doc.body.indexOf('youtu') === -1);
  ok('Settings shows the saved link back (current)', UI.current({ bookingPlaylistUrl: VALID_PL }) === VALID_PL && UI.current({}) === '');
}

console.log('\nC. invalid -> rejected');
{
  const BAD = [
    'http://www.youtube.com/playlist?list=PLx0sYbCqOb8TBPRdmBHs5Iftvv9TPboYG',
    'https://www.youtube.com.evil.test/playlist?list=PLx0sYbCqOb8TBPRdmBHs5Iftvv9TPboYG',
    'https://evil.test/https://www.youtube.com/playlist?list=PLx0sYbCqOb8TBPRdmBHs5Iftvv9TPboYG',
    'https://www.youtube.com@evil.test/playlist?list=PLx0sYbCqOb8TBPRdmBHs5Iftvv9TPboYG',
    'https://www.youtube.com:8443/playlist?list=PLx0sYbCqOb8TBPRdmBHs5Iftvv9TPboYG',
    'https://notyoutube.com/playlist?list=PLx0sYbCqOb8TBPRdmBHs5Iftvv9TPboYG',
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    'https://www.youtube.com/@somechannel',
    'https://www.youtube.com/playlist',
    'https://www.youtube.com/playlist?list=',
    'https://www.youtube.com/playlist?list=short',
    'https://www.youtube.com/playlist?list=PL<script>alert(1)</script>',
    'https://www.youtube.com/playlist?list=PL%22onmouseover%3D1abc',
    'https://www.youtube.com/playlist?list=PLx0sYbCqOb8TBPRdmBHs5Iftvv9TPboYG\nCall us at 555',
    'https://youtu.be/dQw4w9WgXcQ',
    'https://youtu.be/short?list=PLx0sYbCqOb8TBPRdmBHs5Iftvv9TPboYG',
    'https://vimeo.com/showcase/123456',
    'javascript:alert(1)',
    'data:text/html,hi',
    'www.youtube.com/playlist?list=PLx0sYbCqOb8TBPRdmBHs5Iftvv9TPboYG',
    'https://www.youtube.com/playlist?list=' + 'A'.repeat(300),
  ];
  for (const bad of BAD) {
    const label = JSON.stringify(bad.slice(0, 70));
    ok('server rejects ' + label, DL.playlistUrl(bad) === '');
    ok('Settings refuses to save ' + label, UI.saveFields(bad).ok === false);
    const d = decideFor(profileOf('Oaks Roofing', '(555) 010-0101', { bookingPlaylistUrl: bad }), 'contract_signed', 'schedule_confirm');
    ok('a stored ' + label + ' adds no line to the draft', d.doc.body.indexOf('videos on what to expect') === -1);
  }
  for (const odd of [42, true, {}, ['https://www.youtube.com/playlist?list=PLx0sYbCqOb8TBPRdmBHs5Iftvv9TPboYG']]) {
    ok('non-string ' + JSON.stringify(odd) + ' reads as unset on both sides', DL.playlistUrl(odd) === '' && UI.playlistUrl(odd) === '');
  }
  const all = BAD.concat([VALID_PL, 'https://youtu.be/dQw4w9WgXcQ?list=PLx0sYbCqOb8TBPRdmBHs5Iftvv9TPboYG', '', ' ', 'https://m.youtube.com/playlist?si=1&list=PLx0sYbCqOb8TBPRdmBHs5Iftvv9TPboYG']);
  ok('the Settings validator and the server validator agree on every case', all.every((u) => DL.playlistUrl(u) === UI.playlistUrl(u)),
    all.filter((u) => DL.playlistUrl(u) !== UI.playlistUrl(u)).join(' | '));
  ok('Save with an empty box clears the link (a removal, not a rejection)', JSON.stringify(UI.saveFields('  ')) === JSON.stringify({ ok: true, fields: { bookingPlaylistUrl: '' } }));
}

console.log('\nD. nothing sends');
{
  const oaks = profileOf('Oaks Roofing', '(555) 010-0101', { bookingPlaylistUrl: VALID_PL });
  const docs = APPT.map(([ev, kind]) => decideFor(oaks, ev, kind).doc);
  ok('the server returns draft docs only (status draft, nothing marked sent)', docs.every((d) => d.status === 'draft' && !('sentAt' in d) && !('sent' in d)));

  // Drive the real Settings panel in a sandbox: Save must write the one profile
  // field through _saveCompanyProfile and touch no send path.
  const calls = { save: [], send: 0, toasts: [] };
  let clickHandler = null;
  const panelEl = { className: '', innerHTML: '', parentNode: {}, setAttribute() {}, addEventListener(t, fn) { if (t === 'click') clickHandler = fn; } };
  const inputEl = { value: '' };
  const host = { parentNode: { insertBefore() {} }, nextElementSibling: null };
  const document = {
    getElementById(id) {
      if (id === 'cp_businessLicense') return { closest: () => host };
      if (id === 'cp_bookingPlaylistUrl') return inputEl;
      return null;
    },
    createElement() { return panelEl; },
  };
  const spySend = () => { calls.send++; return Promise.resolve(); };
  const window = {
    document,
    _user: { uid: 'u1' }, _userClaims: {},
    _companyProfile: {},
    _saveCompanyProfile(f) { calls.save.push(f); window._companyProfile = Object.assign({}, window._companyProfile, f); return Promise.resolve(window._companyProfile); },
    showToast(m, k) { calls.toasts.push(k + ':' + m); },
    sendEmail: spySend, NBDComms: { sendDraftEmail: spySend, sendEmail: spySend },
    fetch: spySend,
    addEventListener() {},
  };
  const src = fs.readFileSync(path.join(ROOT, 'docs/pro/js/booking-playlist-settings.js'), 'utf8');
  vm.runInNewContext(src, { window, Promise, String, Object, Array, JSON });
  const press = (which) => clickHandler({ target: { closest: () => ({ getAttribute: () => which }) } });
  const flush = () => new Promise((r) => setImmediate(r));

  (async () => {
    ok('the panel renders under the Letterhead panel', typeof clickHandler === 'function' && /Videos for booked customers/.test(panelEl.innerHTML));
    inputEl.value = 'https://evil.test/playlist?list=PLx0sYbCqOb8TBPRdmBHs5Iftvv9TPboYG';
    press('save'); await flush();
    ok('an invalid link is refused: nothing saved, an error toast shown', calls.save.length === 0 && calls.toasts.some((t) => t.indexOf('error:') === 0));
    inputEl.value = VALID_PL + '&si=track';
    press('save'); await flush();
    ok('a valid link saves only { bookingPlaylistUrl } with the canonical link', calls.save.length === 1 && JSON.stringify(calls.save[0]) === JSON.stringify({ bookingPlaylistUrl: VALID_PL }), JSON.stringify(calls.save));
    ok('the saved link shows escaped in the field after the repaint', panelEl.innerHTML.indexOf('value="' + VALID_PL.replace(/&/g, '&amp;') + '"') !== -1);
    press('clear'); await flush();
    ok('Remove link writes an empty value', calls.save.length === 2 && calls.save[1].bookingPlaylistUrl === '');
    ok('no send path was called by Save or Remove', calls.send === 0);
    window._userClaims = { role: 'sales_rep', companyId: 'c1' };
    press('save'); await flush();
    ok('a sales rep cannot save it (the field is read only for them)', calls.save.length === 2);

    const loader = fs.readFileSync(path.join(ROOT, 'docs/pro/js/tenant-account-ui.js'), 'utf8');
    ok('the Settings bundle loads the panel (tenant-account-ui.js)', loader.includes("ScriptLoader.load('js/booking-playlist-settings.js?v=1')"));

    console.log('\n' + passed + ' passed, ' + failed + ' failed');
    if (failed) { console.log('FAILED:\n  - ' + fails.join('\n  - ')); process.exit(1); }
  })().catch((e) => { console.error(e); process.exit(1); });
}

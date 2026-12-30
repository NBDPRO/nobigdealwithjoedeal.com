/**
 * tests/service-area-and-windows-2026-12-29.test.js — the "about N miles away"
 * badge (service-area.js), two-hour arrival windows and the daily limit
 * (arrival-window.js, appt-reminders-logic.js, functions/appt-reminder-templates.js,
 * calendar-feed-logic.js), flag serviceAreaAndWindows. Invented places and names.
 *
 * Run: node tests/service-area-and-windows-2026-12-29.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const R = path.join(__dirname, '..');
const SA = require(path.join(R, 'docs/pro/js/service-area.js'));
const AW = require(path.join(R, 'docs/pro/js/arrival-window.js'));
const AL = require(path.join(R, 'docs/pro/js/appt-reminders-logic.js'));
const SW = require(path.join(R, 'docs/pro/js/schedule-window.js'));
const LE = require(path.join(R, 'docs/pro/js/lead-events.js'));
const T = require(path.join(R, 'functions/appt-reminder-templates.js'));
const PL = require(path.join(R, 'functions/pixel-draft-logic.js'));
const CF = require(path.join(R, 'functions/calendar-feed-logic.js'));
const GC = require(path.join(R, 'functions/google-calendar-logic.js'));
const load = (p, w, extra) => vm.runInNewContext(fs.readFileSync(path.join(R, p), 'utf8'), Object.assign({ window: w, document: w.document, console: { warn() {} }, Date, Intl, setTimeout: (f) => f(), CustomEvent: function () {}, module: undefined }, extra));

let passed = 0; const fails = [];
const ok = (n, c, d) => { if (c) { passed++; console.log('  ✓ ' + n); } else { fails.push(n); console.log('  ✗ ' + n + (d === undefined ? '' : '\n      ' + JSON.stringify(d))); } };
const H = 3600000, NY = 'America/New_York';
const tick = () => new Promise((r) => setTimeout(r, 5));

(async () => {
  console.log('\n1. The service area');
  const home = { lat: 40, lng: -84 };
  ok('one degree north is about 69 miles', Math.round(SA.miles(home, { lat: 41, lng: -84 })) === 69);
  const area = SA.areaOf({ serviceArea: { lat: 40, lng: -84, radiusMiles: 25 } });
  ok('inside or right on the spot: nothing', SA.outsideMiles(area, home) === 0 && SA.outsideMiles(area, { lat: 40.3, lng: -84 }) === 0);
  ok('outside: whole miles', SA.outsideMiles(area, { lat: 41, lng: -84 }) === 69 && SA.badgeText(69) === 'about 69 miles away');
  ok('no value set, or half set = no area', [null, {}, { serviceArea: {} }, { serviceArea: { radiusMiles: 25 } }, { serviceArea: { lat: 40, lng: -84 } }, { serviceArea: { lat: null, lng: null, radiusMiles: 25 } }, { serviceArea: { lat: 0, lng: 0, radiusMiles: 25 } }].every((p) => SA.areaOf(p) === null));
  ok('a missing coordinate is not zero', SA.coord(null, null) === null && SA.coord('', '') === null && SA.coord('40.1', '-84.2').lat === 40.1);
  ok('online leads only', SA.isOnline({ publicLeadId: 'x' }) && SA.isOnline({ source: 'Website — Estimate' }) && !SA.isOnline({ source: 'Referral' }) && !SA.isOnline(null));

  const NOW = Date.now();
  const page = (o) => {
    const w = Object.assign({ NBDFlags: { enabled: () => o.flag !== false }, _companyProfile: { serviceArea: { lat: 40, lng: -84, radiusMiles: 25 } }, addEventListener() {}, asked: [], drawn: 0,
      document: { getElementById: () => null, addEventListener() {} } }, o.w);
    w.geocode = async (a) => { w.asked.push(a); return { lat: '41', lon: '-84' }; };
    w.renderLeads = () => { w.drawn++; }; w._leads = [];
    load('docs/pro/js/service-area.js', w);
    return w;
  };
  const far = { id: 'L1', publicLeadId: 'p1', lat: 41, lng: -84, address: '1 Example Rd, Sampletown', createdAt: NOW };
  let w = page({});
  ok('the badge names the distance and claims nothing else', /about 69 miles away/.test(w.NBDServiceArea.badge(far)) && !/style=|on[a-z]+=/.test(w.NBDServiceArea.badge(far)));
  ok('a referral from the same place gets none', w.NBDServiceArea.badge(Object.assign({}, far, { publicLeadId: '' })) === '');
  ok('flag off: none; no setting: none', page({ flag: false }).NBDServiceArea.badge(far) === '' && page({ w: { _companyProfile: {} } }).NBDServiceArea.badge(far) === '');
  const bare = { id: 'L2', publicLeadId: 'p2', address: '2 Example Rd, Sampletown', createdAt: NOW };
  ok('no coordinates: no badge yet, one lookup', w.NBDServiceArea.badge(bare) === '' && w.NBDServiceArea.badge(bare) === '');
  await tick();
  ok('then the badge, and the board draws again', w.asked.length === 1 && /about 69/.test(w.NBDServiceArea.badge(bare)) && w.drawn > 0, w.asked);
  for (let i = 0; i < 30; i++) w.NBDServiceArea.badge(Object.assign({}, bare, { id: 'M' + i }));
  await tick();
  ok('never more than ten lookups in a visit', w.asked.length === 10, w.asked.length);
  const old = page({}); old.NBDServiceArea.badge(Object.assign({}, bare, { createdAt: NOW - 90 * 24 * H }));
  ok('an old lead is never looked up', old.asked.length === 0);

  console.log('\n2. Settings');
  const boxes = { sa_address: { value: '9 Sample St' }, sa_radius: { value: '30' }, sa_daily: { value: '6' } };
  let saved = null, said = [];
  const sp = page({ w: { _user: { uid: 'u1' }, _userClaims: {}, showToast: (m) => said.push(m), _saveCompanyProfile: async (d) => { saved = d; }, _companyProfile: {}, document: { getElementById: (id) => boxes[id] || null, addEventListener() {} } } });
  await sp.NBDServiceArea.save();
  ok('saves the address, its place on the map, the miles and the daily limit', saved && JSON.stringify(saved) === JSON.stringify({ serviceArea: { address: '9 Sample St', lat: 41, lng: -84, radiusMiles: 30 }, maxAppointmentsPerDay: 6 }), saved);
  saved = null; boxes.sa_radius.value = '30.5'; await sp.NBDServiceArea.save();
  ok('a bad number is refused', saved === null && /whole number/.test(said[said.length - 1]));
  boxes.sa_radius.value = ''; boxes.sa_daily.value = ''; await sp.NBDServiceArea.save();
  ok('blank turns both off', saved.serviceArea.radiusMiles === null && saved.maxAppointmentsPerDay === null);
  saved = null; sp._userClaims = { role: 'manager', companyId: 'c' }; await sp.NBDServiceArea.save();
  ok('only the owner or an admin saves', saved === null);

  console.log('\n3. The window');
  const at = (ymd, hm) => SW.localToUtcMs(ymd, hm, NY);
  ok('the start to two hours later, across noon', AW.windowText(at('2026-07-08', '11:00'), NY) === '11:00 AM to 1:00 PM');
  ok('summer and winter both read as local time', AW.windowText(at('2026-01-08', '14:00'), NY) === '2:00 PM to 4:00 PM' && AW.windowText(at('2026-07-08', '14:00'), NY) === '2:00 PM to 4:00 PM');
  ok('on the days the clocks change', AW.windowText(at('2026-03-08', '09:00'), NY) === '9:00 AM to 11:00 AM' && AW.windowText(at('2026-11-01', '09:00'), NY) === '9:00 AM to 11:00 AM');
  ok('another company\'s zone', AW.windowText(at('2026-07-08', '14:00'), 'America/Chicago') === '1:00 PM to 3:00 PM');
  ok('the browser and the server agree on the length', AW.WINDOW_MIN === T.ARRIVAL_WINDOW_MIN);
  const S = at('2026-07-08', '14:00');
  const ev = { id: 'T1', type: 'event', title: 'Roof check', eventAt: new Date(S).toISOString(), arrivalWindowMin: 120, timeZone: NY, notes: 'Side gate' };
  const plain = Object.assign({}, ev); delete plain.arrivalWindowMin;
  ok('an appointment without the mark has no window', AW.hasWindow(ev) && !AW.hasWindow(plain));

  console.log('\n4. The drafted texts');
  const draft = (key, now, events) => {
    const p = T.pickAppointment(key, T.appointmentStarts({}, [], NY, SW), T.eventWindows(events), now);
    return p && PL.buildLeadTextDraft(key, { firstName: 'Pat' }, ['Example Roofing'], T.whenWords(p.ms, now, NY, p.windowMin)).body;
  };
  ok('day before', /see you tomorrow between 2:00 PM and 4:00 PM\./.test(draft('ar_day_before', S - 20 * H, [ev])), draft('ar_day_before', S - 20 * H, [ev]));
  ok('two hours before', /see you today between 2:00 PM and 4:00 PM\./.test(draft('ar_two_hours', S - 2 * H, [ev])));
  ok('on my way, up to the end of the window', /for our 2:00 PM to 4:00 PM appointment\./.test(draft('ar_on_my_way', S + 90 * 60000, [ev])) && draft('ar_on_my_way', S + 2 * H, [ev]) === null);
  ok('an unmarked, done or cancelled event drafts nothing, as before', [plain, Object.assign({}, ev, { done: true }), Object.assign({}, ev, { cancelled: true })].every((e) => draft('ar_two_hours', S - 2 * H, [e]) === null));
  const p1 = T.pickAppointment('ar_two_hours', [S], [], S - 2 * H);
  ok('a booking without a window reads as it did', PL.buildLeadTextDraft('ar_two_hours', {}, ['Example Roofing'], T.whenWords(p1.ms, S - 2 * H, NY, p1.windowMin)).body.includes('we will see you today at 2:00 PM. Reply here'));
  ok('the same time in both lists is one appointment, with its window', T.pickAppointment('ar_two_hours', [S], T.eventWindows([ev]), S - 2 * H).windowMin === 120);
  const list = (now, cache) => AL.buildReminders([{ id: 'L1', firstName: 'Pat' }], [], now, { tz: NY, sw: SW, taskCache: cache }).rows;
  ok('the reminder list shows it too', list(S - 2 * H, { L1: [ev] })[0].when === 'Today · 2:00 PM to 4:00 PM' && list(S - 2 * H, { L1: [plain] }).length === 0);
  ok('the list and the server agree on when each one is due', ['ar_day_before', 'ar_two_hours', 'ar_on_my_way'].every((k) => { for (let m = -30 * 60; m <= 180; m += 5) if (AL.isDue(k, S, S + m * 60000, 120) !== T.isDue(k, S, S + m * 60000, 120)) return false; return true; }));

  console.log('\n5. The calendar entry and the email');
  const lead = { firstName: 'Pat', lastName: 'Example', address: '3 Example Rd' };
  const cal = (e) => CF.leadEventToAppointment(e, lead, 'L1', 'T1');
  ok('the notes start with the window; the entry keeps its own time', cal(ev).description === 'Arrival window: 2:00 PM to 4:00 PM\nSide gate' && cal(ev).endTime === cal(plain).endTime);
  ok('an entry without the mark is unchanged, and a bad zone cannot break the feed', cal(plain).description === 'Side gate' && /2:00 PM/.test(cal(Object.assign({}, ev, { timeZone: 'Nowhere/Land' })).description));
  ok('Google picks up a change of window', GC.eventTaskFieldsChanged(plain, ev) === true && GC.eventTaskFieldsChanged(ev, Object.assign({}, ev)) === false);
  const f = AW.emailFields(ev, lead, NY);
  ok('the email blanks', f.inspectionDate === 'Wednesday, July 8' && f.inspectionTime === 'arriving between 2:00 PM and 4:00 PM' && f.customerName === 'Pat Example');

  console.log('\n6. The daily limit warns and never stops');
  ok('counts live events and bookings', AW.countDay([ev, { type: 'event', cancelled: true }, { type: 'task' }], [{ status: 'booked' }, { status: 'cancelled' }]) === 2);
  ok('says so at the limit, not before', AW.limitText('Wed, Jul 8', 6, 6) === 'Heads up: Wed, Jul 8 already has 6 appointments, and your limit is 6 a day. You can still add this one.' && AW.limitText('x', 5, 6) === '' && AW.limitText('x', 9, 0) === '');
  ok('no limit set, or a silly one = none', [undefined, null, 0, 'x', 3.5, 99].every((n) => AW.dailyLimit({ maxAppointmentsPerDay: n }) === 0) && AW.dailyLimit({ maxAppointmentsPerDay: 6 }) === 6);

  const box = { checked: true }, note = { textContent: '' }, when = { value: '2026-07-08T14:00' };
  let wrote = null, plainAdd = 0, flag = true, wheres = [];
  const cw = { NBDFlags: { enabled: () => flag }, _companyProfile: { maxAppointmentsPerDay: 1, timeZone: NY }, _userClaims: {}, auth: { currentUser: { uid: 'u1', email: 'a@example.com' } }, db: {}, dispatchEvent() {},
    NBDScheduleWindow: SW, NBDLeadEvents: { build: LE.build, findOpenDuplicate: async () => null, add: async () => { plainAdd++; return 'P'; } },
    collectionGroup: () => 'tasks', collection: () => 'c', where: (...a) => { wheres.push(a); return a; }, query: (...a) => a, getDocs: async (q) => ({ docs: q[0] === 'tasks' ? [{ data: () => ev }] : [] }),
    addDoc: async (c, d) => { wrote = d; return { id: 'N' }; }, document: { getElementById: (id) => ({ eventWindow: box, eventDayNote: note, eventWhen: when })[id] || null, addEventListener() {} } };
  load('docs/pro/js/arrival-window.js', cw);
  await cw.NBDArrivalWindow.checkDay();
  ok('the note is there', /already has 1 appointment, and your limit is 1/.test(note.textContent), note.textContent);
  ok('the day is the company\'s day', wheres.some((a) => a[0] === 'eventAt' && a[1] === '>=' && a[2] === '2026-07-08T04:00:00.000Z') && wheres.some((a) => a[0] === 'eventAt' && a[1] === '<' && a[2] === '2026-07-09T04:00:00.000Z'), wheres);
  await cw.NBDArrivalWindow.add('L1', { title: 'Roof check', when: when.value, timeZone: NY });
  ok('and the appointment still saves, with its window', wrote && wrote.arrivalWindowMin === 120 && wrote.type === 'event' && plainAdd === 0);
  box.checked = false; wrote = null; await cw.NBDArrivalWindow.add('L1', { title: 'x', when: when.value });
  ok('box off: the usual writer, no mark', wrote === null && plainAdd === 1);
  ok('the row says what the customer was told', /Customer told: 2:00 PM to 4:00 PM/.test(cw.NBDArrivalWindow.rowHtml(ev)) && cw.NBDArrivalWindow.rowHtml(plain) === '');
  flag = false; box.checked = true; await cw.NBDArrivalWindow.add('L1', { title: 'x', when: when.value });
  ok('flag off: nothing new', plainAdd === 2 && cw.NBDArrivalWindow.rowHtml(ev) === '');

  console.log('\n' + passed + ' passed, ' + fails.length + ' failed');
  if (fails.length) { fails.forEach((x) => console.log(' - ' + x)); process.exit(1); }
})();

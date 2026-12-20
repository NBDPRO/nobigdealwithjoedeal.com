/**
 * tests/archived-hidden-readers-visit-chips-2026-12-20.test.js
 *
 * Joe, 2026-12-20: "Skip hidden customers in the chips." Visit capture suggests
 * who a recorded visit was with: by the calendar, by the name said in the
 * recording, and by GPS. Those rules used to read every customer that was not
 * deleted, ARCHIVED cards included, so an archived customer was offered as a
 * tap-to-pick chip and a same-name pair (one archived, one live) made the
 * said-name chip ambiguous, which is a refusal: no chip at all. They now skip
 * `archived === true` wherever they already skipped `deleted === true`, so only
 * live customers are offered.
 *
 *   A. functions/visit-capture-logic.js rankSuggestions, the server's chips:
 *      said name, calendar (by id and by name), GPS, each in three shapes:
 *      archived only (no chip), archived + live (the live card wins, no
 *      ambiguity) and two live (still ambiguous, exactly as before).
 *   B. THE HARD INVARIANT, both directions. The do-not-record purge still sees
 *      EVERY non-deleted card: a named (or GPS-matched) do-not-record customer
 *      whose card was archived still sets dnrMatch and the recording is purged.
 *      Only the chips changed. (The whole-pipeline pin for the archived
 *      do-not-record customer lives in visit-capture-pipeline-2026-10-13.test.js.)
 *   C. Non-archived behaviour is unchanged: a battery of scenarios with no
 *      archived card, each result compared with the exact JSON the code
 *      returned before this change; `archived: false` / null / missing are live.
 *   D. The phone's own chips (docs/pro/js/visit-recorder-logic.js suggest and
 *      mergeChips): a stored server chip for a customer who has since been
 *      archived is dropped, an archived card is never a local chip, and a live
 *      card beats an archived same-name card. (The screens that show them are
 *      pinned in visit-recorder-ui-2026-10-15.test.js.)
 *
 * Names, numbers and addresses are invented. Pure functions; no network.
 * Run: node tests/archived-hidden-readers-visit-chips-2026-12-20.test.js
 */
'use strict';

const path = require('path');

const ROOT = path.join(__dirname, '..');
const LG = require(path.join(ROOT, 'functions', 'visit-capture-logic.js'));
const VR = require(path.join(ROOT, 'docs', 'pro', 'js', 'visit-recorder-logic.js'));

let passed = 0, failed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail ? '\n      ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : '')); }
}
const J = (x) => JSON.stringify(x);

const NOW = Date.parse('2026-12-20T20:00:00Z');
const START = Date.parse('2026-12-20T19:10:00Z');
const ids = (r) => r.suggestions.map((s) => s.leadId);

// ── fixtures: every card is invented ─────────────────────────────────────
let seq = 0;
const card = (id, first, last, address, extra) => Object.assign({ id, userId: 'uOwner', companyId: 'uOwner', firstName: first, lastName: last, address, _n: ++seq }, extra || {});
const withArchived = (c) => Object.assign({}, c, { archived: true });
const R = (o) => LG.rankSuggestions(Object.assign({ capture: { startedAtMs: START }, transcript: '', callerFacts: null, leads: [], appointments: [], nowMs: NOW }, o));
const apptAt = (leadId, offMin, extra) => Object.assign({ id: 'a1', leadId, startTime: START + offMin * 60000, status: 'confirmed' }, extra || {});

// the returning customer: an old archived card and the fresh live card (Joe's "archived customer gets a fresh card")
const RIV_OLD = withArchived(card('RIV_OLD', 'Pat', 'Rivers', '12 Elm Street, Florence, KY 41042'));
const RIV_NEW = card('RIV_NEW', 'Pat', 'Rivers', '12 Elm Street, Florence, KY 41042');
const SAID_RIV = 'Hi this is Pat Rivers, thanks for having me out about the roof.';
// a customer that exists only as an archived card
const ARCH_ONLY = withArchived(card('ARCH_ONLY', 'Quinn', 'Archer', '90 Hill Road, Union, KY 41091'));
const SAID_ARCH = 'Hi this is Quinn Archer, about the leak over the porch.';
// two live customers with one name
const REED_A = card('REED_A', 'Sam', 'Reed', '5 Birch Lane, Erlanger, KY 41018');
const REED_B = card('REED_B', 'Sam', 'Reed', '19 Cedar Court, Hebron, KY 41048');
const SAID_REED = 'Hi this is Sam Reed, thanks for coming out.';

// ═══════════════════════════════════════════════════════════════════════════
console.log('A. The server\'s chips skip archived customers');
{
  // the name said in the recording
  let r = R({ transcript: SAID_ARCH, leads: [ARCH_ONLY] });
  ok('SAID: a customer who exists only as an ARCHIVED card is not offered', r.suggestions.length === 0 && r.dnrMatch === null && r.autoAttach === false, J(r));
  r = R({ transcript: SAID_ARCH, leads: [card('ARCH_ONLY', 'Quinn', 'Archer', '90 Hill Road, Union, KY 41091')] });
  ok('SAID control: the same customer on a LIVE card is offered, with the evidence', r.suggestions.length === 1 && r.suggestions[0].leadId === 'ARCH_ONLY' && /Matched by what was said/.test(r.suggestions[0].evidence), J(r));
  r = R({ transcript: SAID_RIV, leads: [RIV_OLD, RIV_NEW] });
  ok('SAID: archived + live card with one name: the LIVE card is the chip (the pair is no longer ambiguous)', r.suggestions.length === 1 && r.suggestions[0].leadId === 'RIV_NEW' && /Matched by what was said/.test(r.suggestions[0].evidence), J(r));
  r = R({ transcript: SAID_RIV, leads: [RIV_NEW, RIV_OLD] });
  ok('SAID: ...whichever order the cards load in', r.suggestions.length === 1 && r.suggestions[0].leadId === 'RIV_NEW', J(r));
  r = R({ transcript: SAID_RIV, leads: [Object.assign({}, RIV_NEW, { archived: false }), RIV_OLD] });
  ok('SAID: ...and archived:false on the live card is still live', r.suggestions.length === 1 && r.suggestions[0].leadId === 'RIV_NEW', J(r));
  r = R({ transcript: SAID_REED, leads: [REED_A, REED_B] });
  ok('SAID control: TWO LIVE same-name customers stay ambiguous: no chip, exactly as before', r.suggestions.length === 0 && r.dnrMatch === null, J(r));
  r = R({ transcript: SAID_REED, leads: [REED_A, REED_B, withArchived(card('REED_OLD', 'Sam', 'Reed', '5 Birch Lane, Erlanger, KY 41018'))] });
  ok('SAID control: two live + one archived with one name is still ambiguous (the archived card changes nothing)', r.suggestions.length === 0, J(r));
  r = R({ transcript: SAID_REED, leads: [REED_A, withArchived(REED_B)] });
  ok('SAID: one live + one archived Sam Reed: the live card is the chip', r.suggestions.length === 1 && r.suggestions[0].leadId === 'REED_A', J(r));
  // the notes' caller facts (the second ranking, name + street / town)
  const facts = { name: 'Sam Reed', street: '19 Cedar Court', town: null, service: null };
  r = R({ transcript: 'Hi this is Sam.', callerFacts: facts, leads: [REED_A, withArchived(REED_B)] });
  ok('FACTS: the caller\'s name + street naming an ARCHIVED card offers nothing (the live Sam Reed lives on another street)', r.suggestions.length === 0, J(r));
  r = R({ transcript: 'Hi this is Sam.', callerFacts: facts, leads: [REED_A, REED_B] });
  ok('FACTS control: the same facts on the live card pick it', r.suggestions.length === 1 && r.suggestions[0].leadId === 'REED_B', J(r));
  r = R({ transcript: 'Hi this is Sam.', callerFacts: { name: 'Sam Reed', street: null, town: 'Erlanger', service: null }, leads: [REED_A, withArchived(card('REED_NOADDR', 'Sam', 'Reed', ''))] });
  ok('FACTS: an archived same-name card with NO address no longer blocks the live card (name + town)', r.suggestions.length === 1 && r.suggestions[0].leadId === 'REED_A', J(r));
  r = R({ transcript: 'Hi this is Sam.', callerFacts: { name: 'Sam Reed', street: null, town: 'Erlanger', service: null }, leads: [REED_A, card('REED_NOADDR', 'Sam', 'Reed', '')] });
  ok('FACTS control: a LIVE same-name card with no address still blocks it (refusal, as before)', r.suggestions.length === 0, J(r));

  // the calendar, by the appointment's own customer id
  r = R({ leads: [ARCH_ONLY], appointments: [apptAt('ARCH_ONLY', 10)] });
  ok('CALENDAR: an appointment on an ARCHIVED customer offers nothing', r.suggestions.length === 0 && r.dnrMatch === null, J(r));
  r = R({ leads: [card('ARCH_ONLY', 'Quinn', 'Archer', '90 Hill Road, Union, KY 41091')], appointments: [apptAt('ARCH_ONLY', 10)] });
  ok('CALENDAR control: the same appointment on a LIVE customer is a chip', r.suggestions.length === 1 && r.suggestions[0].leadId === 'ARCH_ONLY' && /On your calendar/.test(r.suggestions[0].evidence), J(r));
  r = R({ leads: [ARCH_ONLY, REED_A], appointments: [apptAt('ARCH_ONLY', 10), apptAt('REED_A', -20, { id: 'a2' })] });
  ok('CALENDAR: two on the calendar that hour, one archived: only the live one, and it is not "one of 2"', r.suggestions.length === 1 && r.suggestions[0].leadId === 'REED_A' && !/one of/.test(r.suggestions[0].evidence) && r.suggestions[0].score >= 90, J(r));
  // by the name on the appointment (no customer id)
  const byName = (extra) => apptAt(null, 10, Object.assign({ title: 'Pat Rivers' }, extra || {}));
  r = R({ leads: [RIV_OLD, RIV_NEW], appointments: [byName()] });
  ok('CALENDAR by name: archived + live Pat Rivers: the live card is matched by name (the pair is no longer two hits)', r.suggestions.length === 1 && r.suggestions[0].leadId === 'RIV_NEW' && /matched by name/.test(r.suggestions[0].evidence), J(r));
  r = R({ leads: [RIV_OLD], appointments: [byName()] });
  ok('CALENDAR by name: only the archived Pat Rivers: nothing', r.suggestions.length === 0, J(r));
  r = R({ leads: [RIV_OLD, RIV_NEW], appointments: [apptAt('RIV_OLD', 10, { title: 'Pat Rivers' })] });
  ok('CALENDAR: an appointment booked on the ARCHIVED card of a returning customer lands on the live card with the same name', r.suggestions.length === 1 && r.suggestions[0].leadId === 'RIV_NEW', J(r));
  r = R({ leads: [Object.assign({}, RIV_NEW, { id: 'RIV_NEW2' }), RIV_NEW], appointments: [byName()] });
  ok('CALENDAR by name control: two LIVE Pat Rivers still match nothing by name', r.suggestions.length === 0, J(r));

  // GPS: exactly one mapped customer inside the radius
  const pin = (id, dLat, extra) => card(id, 'Mm' + id, 'Mapped' + id, id + ' River Road, Covington, KY', Object.assign({ lat: 39.5 + dLat, lng: -84.9 }, extra || {}));
  const fix = { startedAtMs: START, lat: 39.5, lng: -84.9, accuracyM: 5 };
  r = R({ capture: fix, leads: [pin('P1', 0, { archived: true })] });
  ok('GPS: the only mapped customer here is ARCHIVED: no chip', r.suggestions.length === 0 && r.dnrMatch === null, J(r));
  r = R({ capture: fix, leads: [pin('P1', 0)] });
  ok('GPS control: the same customer on a LIVE card is a chip', r.suggestions.length === 1 && r.suggestions[0].leadId === 'P1' && /Only customers with a map pin/.test(r.suggestions[0].evidence), J(r));
  r = R({ capture: fix, leads: [pin('P1', 0, { archived: true }), pin('P2', 0.0001)] });
  ok('GPS: one archived + one live in the radius: the live one is the chip (an archived neighbour no longer blocks "exactly one")', r.suggestions.length === 1 && r.suggestions[0].leadId === 'P2', J(r));
  r = R({ capture: fix, leads: [pin('P1', 0), pin('P2', 0.0001)] });
  ok('GPS control: TWO LIVE mapped customers in the radius: GPS stays silent, as before', r.suggestions.length === 0, J(r));

  // the final list has no archived card whatever signal found it
  r = R({ transcript: SAID_RIV, capture: fix, leads: [RIV_OLD, RIV_NEW, pin('P1', 0, { archived: true })], appointments: [apptAt('ARCH_ONLY', 5)] });
  ok('ALL SIGNALS: no archived card reaches the final list', r.suggestions.every((s) => s.leadId === 'RIV_NEW') && r.suggestions.length === 1, J(r));
}

// ═══════════════════════════════════════════════════════════════════════════
console.log('\nB. HARD INVARIANT: the do-not-record purge still sees archived cards');
{
  const DNR = (extra) => card('DNR1', 'Dana', 'Doerr', '7 Pine Road, Burlington, KY 41005', Object.assign({ doNotRecord: true }, extra || {}));
  const SAID_DNR = 'Hi this is Dana Doerr at 7 Pine Road, about the roof.';
  let r = R({ transcript: SAID_DNR, leads: [DNR()] });
  ok('control: a LIVE do-not-record customer named in the recording sets dnrMatch, no chip', r.dnrMatch && r.dnrMatch.leadId === 'DNR1' && r.suggestions.length === 0, J(r));
  r = R({ transcript: SAID_DNR, leads: [DNR({ archived: true })] });
  ok('an ARCHIVED do-not-record customer named in the recording STILL sets dnrMatch (the purge sees hidden cards), no chip', r.dnrMatch && r.dnrMatch.leadId === 'DNR1' && /their name said/.test(r.dnrMatch.why) && r.suggestions.length === 0, J(r));
  r = R({ transcript: 'Hi, this is Dana, about the roof.', callerFacts: { name: 'Dana Doerr', street: '7 Pine Road', town: null, service: null }, leads: [DNR({ archived: true })] });
  ok('...named only in the notes\' caller facts (the second ranking): dnrMatch', r.dnrMatch && r.dnrMatch.leadId === 'DNR1' && r.suggestions.length === 0, J(r));
  const fix = { startedAtMs: START, lat: 39.2, lng: -84.4, accuracyM: 5 };
  r = R({ capture: fix, leads: [DNR({ lat: 39.2, lng: -84.4 })] });
  ok('control: GPS landing on a LIVE do-not-record customer sets dnrMatch (why GPS)', r.dnrMatch && r.dnrMatch.why === 'GPS' && r.suggestions.length === 0, J(r));
  r = R({ capture: fix, leads: [DNR({ lat: 39.2, lng: -84.4, archived: true })] });
  ok('GPS landing on an ARCHIVED do-not-record customer STILL sets dnrMatch', r.dnrMatch && r.dnrMatch.leadId === 'DNR1' && r.dnrMatch.why === 'GPS' && r.suggestions.length === 0, J(r));
  // the other direction: an archived customer who is NOT do-not-record is no purge and no chip
  r = R({ transcript: SAID_ARCH, leads: [ARCH_ONLY] });
  ok('an archived customer who is NOT do-not-record: no purge and no chip (nothing is lost, the recording is kept)', r.dnrMatch === null && r.suggestions.length === 0, J(r));
  // the call matcher itself: the explicit option is what keeps the purge honest
  const call = { leadId: null, contactName: '', summary: '', transcript: SAID_DNR };
  const CL = require(path.join(ROOT, 'functions', 'call-center-logic.js'));
  ok('the matcher with includeArchived:true sees the archived card; the default skips it (the split is an explicit option)',
    (CL.suggestLeadForCall(call, [DNR({ archived: true })], { includeArchived: true }) || {}).leadId === 'DNR1' && CL.suggestLeadForCall(call, [DNR({ archived: true })]) === null);
  // KNOWN LIMIT, unchanged by this work: a same-name pair where only the ARCHIVED card is do-not-record is
  // ambiguous for the purge (two matches), so the recording is kept, exactly as before; the live twin is now the chip.
  r = R({ transcript: SAID_DNR, leads: [DNR({ archived: true }), card('DNR_FRESH', 'Dana', 'Doerr', '7 Pine Road, Burlington, KY 41005')] });
  ok('KNOWN LIMIT: archived do-not-record card + a live same-name card WITHOUT the flag: two matches for the purge, so no dnrMatch (as before); the live card is the chip',
    r.dnrMatch === null && ids(r).join() === 'DNR_FRESH', J(r));
  // a live do-not-record card is never offered, archived twin or not
  r = R({ transcript: SAID_DNR, leads: [DNR(), withArchived(card('DNR_OLD', 'Dana', 'Doerr', '7 Pine Road, Burlington, KY 41005', { doNotRecord: true }))] });
  ok('a live do-not-record card is never a chip, even when an archived twin shares its name', r.suggestions.length === 0, J(r));
}

// ═══════════════════════════════════════════════════════════════════════════
console.log('\nC. Non-archived behaviour is unchanged (compared with what the code returned before this change)');
{
  const SM = card('L_SMITH', 'Jane', 'Smith', '412 Oak Hill Dr, Florence, KY 41042', { lat: 39.0, lng: -84.6, updatedAt: NOW - 86400000 });
  const JO = card('L_JONES', 'John', 'Jones', '88 Elm St, Union, KY 41091');
  const PL1 = card('L_LEE1', 'Pat', 'Lee', '5 Birch Ln, Erlanger, KY 41018');
  const PL2 = card('L_LEE2', 'Pat', 'Lee', '19 Cedar Ct, Hebron, KY 41048');
  const DN = card('L_DNR', 'Dana', 'Doerr', '7 Pine Rd, Burlington, KY 41005', { doNotRecord: true });
  const M1 = card('L_MAPPED', 'Mary', 'Mapped', '300 River Rd, Covington, KY', { lat: 39.5, lng: -84.9 });
  const M2 = card('L_MAPPED2', 'Mo', 'Mapped', '302 River Rd, Covington, KY', { lat: 39.50005, lng: -84.9 });
  const GONE = card('L_GONE', 'Jane', 'Smith', '1 Gone St', { deleted: true });
  const ALL = [SM, JO, PL1, PL2, DN, M1, M2];
  const SAID = 'Hi this is Jane Smith at 412 Oak Hill Drive, thanks for coming.';
  const gps = (acc, dLat) => ({ startedAtMs: START, lat: 39.5 + (dLat || 0), lng: -84.9, accuracyM: acc });
  const SCEN = {
    appt12: () => R({ leads: ALL, appointments: [apptAt('L_JONES', 12)] }),
    appt75: () => R({ leads: ALL, appointments: [apptAt('L_JONES', 75)] }),
    apptTwo: () => R({ leads: ALL, appointments: [apptAt('L_JONES', 10), apptAt('L_SMITH', -20, { id: 'a2' })] }),
    apptCancelled: () => R({ leads: ALL, appointments: [apptAt('L_JONES', 10, { status: 'cancelled' })] }),
    apptByName: () => R({ leads: ALL, appointments: [apptAt(null, 5, { title: 'John Jones' })] }),
    apptByNameTwin: () => R({ leads: ALL, appointments: [apptAt(null, 5, { title: 'Pat Lee' })] }),
    apptGone: () => R({ leads: ALL.concat([GONE]), appointments: [apptAt('L_GONE', 10)] }),
    said: () => R({ leads: ALL, transcript: SAID }),
    saidTwin: () => R({ leads: ALL, transcript: 'Hi this is Pat Lee, thanks for coming out.' }),
    saidFacts: () => R({ leads: ALL, transcript: 'Hi this is Pat Lee at 5 Birch Lane.', callerFacts: { name: 'Pat Lee', street: '5 Birch Lane', town: null, service: null } }),
    saidPlusAppt: () => R({ leads: ALL, transcript: SAID, appointments: [apptAt('L_SMITH', 5)] }),
    saidVsAppt: () => R({ leads: ALL, transcript: SAID, appointments: [apptAt('L_JONES', 5)] }),
    saidDeletedTwin: () => R({ leads: ALL.concat([GONE]), transcript: SAID }),
    gpsOne: () => R({ leads: ALL.filter((l) => l.id !== 'L_MAPPED2'), capture: gps(20) }),
    gpsTwo: () => R({ leads: ALL, capture: gps(20) }),
    gpsCoarse: () => R({ leads: ALL.filter((l) => l.id !== 'L_MAPPED2'), capture: gps(400) }),
    gpsFar: () => R({ leads: ALL.filter((l) => l.id !== 'L_MAPPED2'), capture: gps(5, 0.0008) }),
    dnrSaid: () => R({ leads: ALL, transcript: 'Hi this is Dana Doerr at 7 Pine Road.' }),
    dnrGps: () => R({ leads: [Object.assign({}, DN, { lat: 39.2, lng: -84.4 }), JO], capture: { startedAtMs: START, lat: 39.2, lng: -84.4, accuracyM: 5 } }),
    recent: () => R({ leads: ALL.map((l) => (l.id === 'L_SMITH' ? Object.assign({}, l, { lastContactedAt: NOW - 3 * 86400000 }) : l)), transcript: SAID, appointments: [apptAt('L_SMITH', 5), apptAt('L_JONES', 6, { id: 'a2' })] }),
    four: () => R({ leads: ALL, appointments: ['L_SMITH', 'L_JONES', 'L_LEE1', 'L_MAPPED'].map((id, i) => apptAt(id, i + 1, { id: 'a' + i })) }),
    none: () => R({ leads: ALL }),
    noLeads: () => R({ leads: [], transcript: SAID, appointments: [apptAt('L_JONES', 5)] }),
  };
  // The exact output of rankSuggestions BEFORE this change, one JSON per scenario, taken from the code as it was on
  // the follow-up's base commit (bd376bef199): chips, scores, evidence strings, order and dnrMatch are all pinned.
  const BEFORE = {
    appt12: {"suggestions":[{"leadId":"L_JONES","name":"John Jones","address":"88 Elm St, Union, KY 41091","signals":["appointment"],"evidence":"On your calendar at 2:22 PM, 12 min after you started.","score":93.2}],"dnrMatch":null,"autoAttach":false},
    appt75: {"suggestions":[],"dnrMatch":null,"autoAttach":false},
    apptTwo: {"suggestions":[{"leadId":"L_JONES","name":"John Jones","address":"88 Elm St, Union, KY 41091","signals":["appointment"],"evidence":"On your calendar at 2:20 PM, 10 min after you started (one of 2 that hour).","score":73.3},{"leadId":"L_SMITH","name":"Jane Smith","address":"412 Oak Hill Dr, Florence, KY 41042","signals":["appointment"],"evidence":"On your calendar at 1:50 PM, 20 min before you started (one of 2 that hour).","score":72.7}],"dnrMatch":null,"autoAttach":false},
    apptCancelled: {"suggestions":[],"dnrMatch":null,"autoAttach":false},
    apptByName: {"suggestions":[{"leadId":"L_JONES","name":"John Jones","address":"88 Elm St, Union, KY 41091","signals":["appointment"],"evidence":"On your calendar at 2:15 PM, 5 min after you started (matched by name).","score":93.7}],"dnrMatch":null,"autoAttach":false},
    apptByNameTwin: {"suggestions":[],"dnrMatch":null,"autoAttach":false},
    apptGone: {"suggestions":[],"dnrMatch":null,"autoAttach":false},
    said: {"suggestions":[{"leadId":"L_SMITH","name":"Jane Smith","address":"412 Oak Hill Dr, Florence, KY 41042","signals":["said"],"evidence":"Matched by what was said: their name said in the recording.","score":85}],"dnrMatch":null,"autoAttach":false},
    saidTwin: {"suggestions":[],"dnrMatch":null,"autoAttach":false},
    saidFacts: {"suggestions":[{"leadId":"L_LEE1","name":"Pat Lee","address":"5 Birch Ln, Erlanger, KY 41018","signals":["said"],"evidence":"Matched by what was said: 5 Birch Ln.","score":85}],"dnrMatch":null,"autoAttach":false},
    saidPlusAppt: {"suggestions":[{"leadId":"L_SMITH","name":"Jane Smith","address":"412 Oak Hill Dr, Florence, KY 41042","signals":["appointment","said"],"evidence":"On your calendar at 2:15 PM, 5 min after you started. Matched by what was said: their name said in the recording.","score":98.7}],"dnrMatch":null,"autoAttach":false},
    saidVsAppt: {"suggestions":[{"leadId":"L_SMITH","name":"Jane Smith","address":"412 Oak Hill Dr, Florence, KY 41042","signals":["said"],"evidence":"Matched by what was said: their name said in the recording.","score":95},{"leadId":"L_JONES","name":"John Jones","address":"88 Elm St, Union, KY 41091","signals":["appointment"],"evidence":"On your calendar at 2:15 PM, 5 min after you started.","score":93.7}],"dnrMatch":null,"autoAttach":false},
    saidDeletedTwin: {"suggestions":[{"leadId":"L_SMITH","name":"Jane Smith","address":"412 Oak Hill Dr, Florence, KY 41042","signals":["said"],"evidence":"Matched by what was said: their name said in the recording.","score":85}],"dnrMatch":null,"autoAttach":false},
    gpsOne: {"suggestions":[{"leadId":"L_MAPPED","name":"Mary Mapped","address":"300 River Rd, Covington, KY","signals":["gps"],"evidence":"About 0 m from 300 River Rd (GPS accuracy 20 m). Only customers with a map pin were checked.","score":70}],"dnrMatch":null,"autoAttach":false},
    gpsTwo: {"suggestions":[],"dnrMatch":null,"autoAttach":false},
    gpsCoarse: {"suggestions":[],"dnrMatch":null,"autoAttach":false},
    gpsFar: {"suggestions":[],"dnrMatch":null,"autoAttach":false},
    dnrSaid: {"suggestions":[],"dnrMatch":{"leadId":"L_DNR","name":"Dana Doerr","why":"their name said on the call"},"autoAttach":false},
    dnrGps: {"suggestions":[],"dnrMatch":{"leadId":"L_DNR","name":"Dana Doerr","why":"GPS"},"autoAttach":false},
    recent: {"suggestions":[{"leadId":"L_SMITH","name":"Jane Smith","address":"412 Oak Hill Dr, Florence, KY 41042","signals":["appointment","said"],"evidence":"On your calendar at 2:15 PM, 5 min after you started (one of 2 that hour). Matched by what was said: their name said in the recording.","score":90},{"leadId":"L_JONES","name":"John Jones","address":"88 Elm St, Union, KY 41091","signals":["appointment"],"evidence":"On your calendar at 2:16 PM, 6 min after you started (one of 2 that hour).","score":73.6}],"dnrMatch":null,"autoAttach":false},
    four: {"suggestions":[{"leadId":"L_SMITH","name":"Jane Smith","address":"412 Oak Hill Dr, Florence, KY 41042","signals":["appointment"],"evidence":"On your calendar at 2:11 PM, right when you started (one of 4 that hour).","score":73.9},{"leadId":"L_JONES","name":"John Jones","address":"88 Elm St, Union, KY 41091","signals":["appointment"],"evidence":"On your calendar at 2:12 PM, 2 min after you started (one of 4 that hour).","score":73.9},{"leadId":"L_LEE1","name":"Pat Lee","address":"5 Birch Ln, Erlanger, KY 41018","signals":["appointment"],"evidence":"On your calendar at 2:13 PM, 3 min after you started (one of 4 that hour).","score":73.8}],"dnrMatch":null,"autoAttach":false},
    none: {"suggestions":[],"dnrMatch":null,"autoAttach":false},
    noLeads: {"suggestions":[],"dnrMatch":null,"autoAttach":false},
  };
  // The clock reads ("2:22 PM") are the one environment-dependent part (ICU puts a narrow no-break space before PM on newer
  // Node builds), so the time of day is masked on both sides; every other character is compared as it was.
  const mask = (t) => t.replace(/\d{1,2}:\d{2}\s*[AP]M/g, '<time>');
  const dump = {};
  Object.keys(SCEN).forEach((k) => { dump[k] = mask(J(SCEN[k]())); });
  Object.keys(SCEN).forEach((k) => ok('unchanged: ' + k, dump[k] === mask(J(BEFORE[k])), dump[k] + '\n      was ' + mask(J(BEFORE[k]))));
  ok('the battery covers every signal (a calendar chip, a said chip, a GPS chip, a purge and a refusal each appear)',
    /On your calendar/.test(dump.appt12) && /Matched by what was said/.test(dump.said) && /map pin/.test(dump.gpsOne) && /"dnrMatch":\{/.test(dump.dnrSaid) && /"suggestions":\[\]/.test(dump.saidTwin));
  // only `archived === true` hides a card
  const flags = [false, null, undefined, 0, '', 'true', 'yes', 1];
  flags.forEach((f) => {
    const r = R({ leads: [Object.assign({}, card('F1', 'Lou', 'Flag', '3 Oak Way, Union, KY'), { archived: f })], transcript: 'Hi this is Lou Flag, about the roof.' });
    ok('archived: ' + J(f === undefined ? 'undefined' : f) + ' is NOT archived: the customer is still offered', ids(r).join() === 'F1', J(r));
  });
  ok('archived: true is archived (control for the rows above)', R({ leads: [Object.assign({}, card('F1', 'Lou', 'Flag', '3 Oak Way, Union, KY'), { archived: true })], transcript: 'Hi this is Lou Flag, about the roof.' }).suggestions.length === 0);
}

// ═══════════════════════════════════════════════════════════════════════════
console.log('\nD. The phone\'s own chips skip archived customers');
{
  const live = (id, name, extra) => Object.assign({ id, name }, extra || {});
  const startedAtMs = Date.parse('2026-12-20T19:10:00Z');
  const appt = (leadId, offMin, extra) => Object.assign({ id: 'ap1', leadId, startTime: startedAtMs + offMin * 60000, status: 'confirmed' }, extra || {});
  const S = (o) => VR.suggest(Object.assign({ startedAtMs, preLeadId: null, appointments: [], recentIds: [], leads: [] }, o));
  const leadIds = (chips) => chips.map((c) => c.leadId).join();

  ok('suggest: an archived card in memory (the open customer page can be one) is not a calendar chip', S({ leads: [live('A1', 'Quinn Archer', { archived: true })], appointments: [appt('A1', 10)] }).length === 0);
  ok('suggest control: the same card live is a calendar chip', leadIds(S({ leads: [live('A1', 'Quinn Archer')], appointments: [appt('A1', 10)] })) === 'A1');
  ok('suggest: archived:false is live', leadIds(S({ leads: [live('A1', 'Quinn Archer', { archived: false })], appointments: [appt('A1', 10)] })) === 'A1');
  ok('suggest: an archived card is not a "recent customer" chip', S({ leads: [live('A1', 'Quinn Archer', { archived: true })], recentIds: ['A1'] }).length === 0);
  ok('suggest control: a live recent customer is', leadIds(S({ leads: [live('A1', 'Quinn Archer')], recentIds: ['A1'] })) === 'A1');
  ok('suggest: an archived card in memory is not the chip for the customer the recording was started from', S({ leads: [live('A1', 'Quinn Archer', { archived: true })], preLeadId: 'A1' }).length === 0);
  ok('suggest control: a started-from customer the phone has not loaded is still offered blind (unchanged)', leadIds(S({ leads: [], preLeadId: 'A1' })) === 'A1');
  const byName = { id: 'ap1', title: 'Pat Rivers', startTime: startedAtMs + 5 * 60000, status: 'confirmed' };
  ok('suggest: by the name on the booking, archived + live Pat Rivers: the live card', leadIds(S({ leads: [live('RO', 'Pat Rivers', { archived: true }), live('RN', 'Pat Rivers')], appointments: [byName] })) === 'RN');
  ok('suggest control: by the name on the booking, two LIVE Pat Rivers: nobody', S({ leads: [live('RO', 'Pat Rivers'), live('RN', 'Pat Rivers')], appointments: [byName] }).length === 0);
  ok('suggest: a booking on the archived card of a returning customer lands on the live card with the same name', leadIds(S({ leads: [live('RO', 'Pat Rivers', { archived: true }), live('RN', 'Pat Rivers')], appointments: [Object.assign({}, byName, { leadId: 'RO' })] })) === 'RN');

  const srv = { suggestions: [{ leadId: 'A1', name: 'Quinn Archer', evidence: 'said' }, { leadId: 'B1', name: 'Bea Stone', evidence: 'said' }, { leadId: 'C1', name: 'Cy Moss', evidence: 'cal' }, { leadId: 'D1', name: 'Di Park', evidence: 'cal' }] };
  const memory = [live('B1', 'Bea Stone'), live('C1', 'Cy Moss'), live('D1', 'Di Park')];
  ok('mergeChips: a stored server chip for a customer in the Archived list is dropped, and the next one takes its place (still up to 3)',
    leadIds(VR.mergeChips(srv, [], memory, [live('A1', 'Quinn Archer')])) === 'B1,C1,D1');
  ok('mergeChips: ...a stored server chip for a card that is archived in memory is dropped too', leadIds(VR.mergeChips(srv, [], memory.concat([live('A1', 'Quinn Archer', { archived: true })]))) === 'B1,C1,D1');
  ok('mergeChips control: with no Archived list and A1 unknown to the phone, the stored chip is shown as before', leadIds(VR.mergeChips(srv, [], memory)) === 'A1,B1,C1');
  ok('mergeChips control: three arguments still work (an old caller)', leadIds(VR.mergeChips(srv, [], memory, undefined)) === 'A1,B1,C1' && leadIds(VR.mergeChips(srv, [], memory, null)) === 'A1,B1,C1');
  ok('mergeChips: the phone\'s own chip for an archived customer is dropped as well', leadIds(VR.mergeChips({ suggestions: [] }, [{ leadId: 'A1', name: 'Quinn Archer', kind: 'recent', evidence: 'x' }, { leadId: 'B1', name: 'Bea Stone', kind: 'recent', evidence: 'x' }], memory, [live('A1', 'Quinn Archer')])) === 'B1');
  ok('mergeChips: only archived customers on offer: no chips (the screen then says "No likely match")', VR.mergeChips({ suggestions: [{ leadId: 'A1', name: 'Quinn Archer', evidence: 'said' }] }, [], memory, [live('A1', 'Quinn Archer')]).length === 0);
  ok('mergeChips: a do-not-record check still works beside it (a live do-not-record customer is dropped, an archived one too)',
    leadIds(VR.mergeChips({ suggestions: [{ leadId: 'X1' }, { leadId: 'A1' }, { leadId: 'B1' }] }, [], [live('X1', 'Xe Dnr', { doNotRecord: true }), live('B1', 'Bea Stone')], [live('A1', 'Quinn Archer')])) === 'B1');
  ok('hiddenIdsOf: ids of the Archived list and of archived cards in memory, as strings', typeof VR.hiddenIdsOf === 'function' && (() => { const h = VR.hiddenIdsOf([live(7, 'Seven', { archived: true }), live('B1', 'Bea')], [live('A1', 'Quinn')]); return h['7'] === true && h.A1 === true && !h.B1; })());
  ok('hiddenIdsOf: only archived === true hides (a flag of false, 1, "yes" does not), like the app\'s own Archived split', typeof VR.hiddenIdsOf === 'function' && Object.keys(VR.hiddenIdsOf([live('F', 'f', { archived: false }), live('N', 'n', { archived: 1 }), live('Y', 'y', { archived: 'yes' }), live('M', 'm')], [])).length === 0);
  ok('hiddenIdsOf: garbage in, nothing hidden, no throw', typeof VR.hiddenIdsOf === 'function' && Object.keys(VR.hiddenIdsOf(null, undefined)).length === 0 && Object.keys(VR.hiddenIdsOf([null, 5, {}], [null, {}])).length === 0);
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) { console.log('FAILED: ' + fails.join(' | ')); process.exit(1); }
